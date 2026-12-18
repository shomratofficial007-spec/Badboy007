package expo.modules.badboywakeword
import android.app.*
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.*
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.*
import androidx.core.app.NotificationCompat
import org.tensorflow.lite.Interpreter
import org.tensorflow.lite.DataType
import java.nio.MappedByteBuffer
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import kotlin.math.*

class BadboyWakeWordService : Service() {
 companion object {
  const val ACTION_START_WAKE="expo.modules.badboywakeword.START_WAKE"
  const val ACTION_START_TERMINAL="expo.modules.badboywakeword.START_TERMINAL"
  const val ACTION_STOP_WAKE="expo.modules.badboywakeword.STOP_WAKE"
  const val ACTION_STOP_TERMINAL="expo.modules.badboywakeword.STOP_TERMINAL"
  const val ACTION_STOP_ALL="expo.modules.badboywakeword.STOP_ALL"
  const val ACTION_RESTORE_STATE="expo.modules.badboywakeword.RESTORE_STATE"
  const val NOTIFICATION_ID=7401
 }
 @Volatile private var running=false
 @Volatile private var stopRequested=false
 @Volatile private var audio:AudioRecord?=null
 private var wakeLock:PowerManager.WakeLock?=null
 private var workerThread:Thread?=null
 private var model:Interpreter?=null
 private var noiseSuppressor:NoiseSuppressor?=null
 private var echoCanceler:AcousticEchoCanceler?=null
 private var threshold=0.696f
 private val rate=16000; private val size=16000; private val hop=1600
 private val ring=FloatArray(size); private var pos=0; private var filled=0
 private var last=0L; private var streak=0; private var ema=0.0
 // NotificationChannel requires API 26; the module gate now admits API 26+,
 // and this guard keeps the service safe if it is ever started below that.
 override fun onCreate(){super.onCreate();if(Build.VERSION.SDK_INT>=26){val channel=NotificationChannel("badboy_wake_silent_v2","Hey Badboy",NotificationManager.IMPORTANCE_LOW).apply{setSound(null,null);enableVibration(false);enableLights(false)};getSystemService(NotificationManager::class.java).createNotificationChannel(channel)}}
 override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int{
  try{
   val action=intent?.action
   val saved=CombinedServiceState.load(this)
   if(action==ACTION_STOP_TERMINAL||action==ACTION_STOP_WAKE||action==ACTION_STOP_ALL){
    val updated=NotificationState.afterStopAction(saved,action)
    // Preserve the persisted explicit-stop latch: ServiceActionReceiver sets it
    // for notification Mic Exit / Stop All, while a JS wake stop (settings
    // toggle or voice handoff) must never be recorded as a user Mic Exit.
    val userStoppedWake=CombinedServiceState.isUserStoppedWake(this)
    CombinedServiceState.save(this,updated,userStoppedWake=userStoppedWake)
    if(action!=ACTION_STOP_TERMINAL)stopWakeWorker()
    BadboyWakeWordBridge.terminalUpdated(updated,userStoppedWake)
    if(!updated.wakeWordRunning&&!updated.terminalRunning){
     stopForeground(STOP_FOREGROUND_REMOVE)
     getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
     BadboyWakeWordBridge.stopped()
     stopSelf()
     return START_NOT_STICKY
    }
    refreshNotification(updated)
    return START_STICKY
   }
   val desired=NotificationState.desiredFlags(saved,action)
   // An explicit wake start (notification Start / module start) clears the
   // Mic Exit latch; restores keep whatever was persisted.
   if(action==ACTION_START_WAKE){
    CombinedServiceState.markUserStoppedWake(this,false)
    BadboyWakeWordBridge.userStoppedWake=false
   }
   var wantWake=desired.wakeWordRunning
   var wantTerminal=desired.terminalRunning
   if(wantWake&&checkSelfPermission("android.permission.RECORD_AUDIO")!=PackageManager.PERMISSION_GRANTED){
    wantWake=false
    BadboyWakeWordBridge.update("error",false,"Microphone permission is required to start Hey Badboy.")
   }
   if(Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=PackageManager.PERMISSION_GRANTED){
    running=false
    BadboyWakeWordBridge.update("error",false,"Notification permission is required to show Hey Badboy standby status.")
    stopSelf()
    return START_NOT_STICKY
   }
   if(!wantWake&&!wantTerminal){
    stopSelf()
    return START_NOT_STICKY
   }
   val thresholdExtra=intent?.takeIf{it.hasExtra("threshold")}?.getDoubleExtra("threshold",0.696)
   threshold=(thresholdExtra?:getSharedPreferences(PREFS_NAME,android.content.Context.MODE_PRIVATE).getFloat(PREF_THRESHOLD,0.696f).toDouble()).toFloat()
   val combined=NotificationState.CombinedFlags(wantWake,wantTerminal)
   CombinedServiceState.save(this,combined)
   startForegroundCompat(combined)
   acquireWakeLock()
   BadboyWakeWordBridge.terminalUpdated(combined)
   synchronized(this){
    if(wantWake){
     if(workerThread?.isAlive==true){
      BadboyWakeWordBridge.update(if(running) "listening" else "starting",running)
      return START_STICKY
     }
     stopRequested=false
     workerThread=Thread({detect()},"BadboyWakeWord").also{it.start()}
    }else{
     stopRequested=true
     running=false
    }
   }
   return START_STICKY
  }catch(cause:Exception){
   running=false
   BadboyWakeWordBridge.update("error",false,cause.message?: "Wake word service could not start.")
   stopSelf()
   return START_NOT_STICKY
  }
 }
 private fun startForegroundCompat(combined:NotificationState.CombinedFlags){
  val n=buildNotification(combined)
  if(Build.VERSION.SDK_INT>=29){
   var mask=0
   for(kind in NotificationState.foregroundKinds(combined)){
    mask=mask or when(kind){
     NotificationState.ForegroundKind.MICROPHONE->ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
     NotificationState.ForegroundKind.SPECIAL_USE->if(Build.VERSION.SDK_INT>=34)ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
    }
   }
   startForeground(NOTIFICATION_ID,n,mask)
  }else startForeground(NOTIFICATION_ID,n)
 }
 private fun refreshNotification(combined:NotificationState.CombinedFlags){
  if(!combined.wakeWordRunning&&!combined.terminalRunning){
   stopForeground(STOP_FOREGROUND_REMOVE)
   getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
   stopSelf()
   return
  }
  acquireWakeLock()
  startForegroundCompat(combined)
 }
 private fun buildNotification(combined:NotificationState.CombinedFlags):Notification{
  val title=NotificationState.title(combined)?:"Hey Badboy সক্রিয়"
  val text=when{
   combined.wakeWordRunning&&combined.terminalRunning->"বলুন: Hey Badboy · Terminal চলছে"
   combined.wakeWordRunning->"বলুন: Hey Badboy"
   else->"Local terminal engine চলছে"
  }
  val builder=NotificationCompat.Builder(this,"badboy_wake_silent_v2")
   .setSmallIcon(android.R.drawable.ic_btn_speak_now)
   .setContentTitle(title)
   .setContentText(text)
   .setOngoing(true)
   .setSilent(true)
  for(actionKind in NotificationState.actions(combined)){
   val (icon,action,code)=when(actionKind){
    NotificationState.ActionKind.TERMINAL->Triple(expo.modules.badboywakeword.R.drawable.ic_badboy_terminal,ACTION_STOP_TERMINAL,7411)
    NotificationState.ActionKind.MIC->Triple(expo.modules.badboywakeword.R.drawable.ic_badboy_mic,ACTION_STOP_WAKE,7412)
   }
   val pendingIntent=Intent(this,ServiceActionReceiver::class.java).setAction(action)
   val pending=PendingIntent.getBroadcast(this,code,pendingIntent,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
   builder.addAction(icon,"Exit",pending)
  }
  return builder.build()
 }
 private fun stopWakeWorker(){
  stopRequested=true
  running=false
  val worker=workerThread
  if(worker!=null&&worker!==Thread.currentThread()){
   try{worker.join(1500)}catch(_:InterruptedException){Thread.currentThread().interrupt()}
  }
  synchronized(this){if(workerThread===worker)workerThread=null}
 }
 private fun attachAudioEffects(sessionId:Int){
  try{
   if(NoiseSuppressor.isAvailable()){
    noiseSuppressor=NoiseSuppressor.create(sessionId)?.also{effect:NoiseSuppressor->effect.setEnabled(true)}
   }
  }catch(_:Exception){noiseSuppressor=null}
  try{
   if(AcousticEchoCanceler.isAvailable()){
    echoCanceler=AcousticEchoCanceler.create(sessionId)?.also{effect:AcousticEchoCanceler->effect.setEnabled(true)}
   }
  }catch(_:Exception){echoCanceler=null}
 }
 private fun releaseAudioEffects(){
  try{noiseSuppressor?.enabled=false}catch(_:Exception){}
  try{noiseSuppressor?.release()}catch(_:Exception){}
  noiseSuppressor=null
  try{echoCanceler?.enabled=false}catch(_:Exception){}
  try{echoCanceler?.release()}catch(_:Exception){}
  echoCanceler=null
 }
 @Synchronized private fun acquireWakeLock(){
  val pm=getSystemService(POWER_SERVICE) as PowerManager
  if(wakeLock?.isHeld!=true){
   wakeLock=pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"$packageName:BadboyWakeWord").apply{
    setReferenceCounted(false)
    acquire()
   }
  }
 }
 @Synchronized private fun releaseWakeLock(){
  val lock=wakeLock
  if(lock?.isHeld==true)lock.release()
  wakeLock=null
 }
 private fun modelBuffer():MappedByteBuffer{
  val descriptor=assets.openFd("wake.tflite")
  return descriptor.createInputStream().use{input->
   input.channel.map(FileChannel.MapMode.READ_ONLY,descriptor.startOffset,descriptor.length)
  }
 }
 private fun detect(){
  try{
   Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
   if(stopRequested)return
   model=Interpreter(modelBuffer(),Interpreter.Options().setNumThreads(2))
   model!!.allocateTensors()
   val inputTensor=model!!.getInputTensor(0)
   val inputShape=inputTensor.shape()
   require(inputShape.contentEquals(intArrayOf(1,40,101))){
    "TFLite input shape mismatch: expected [1, 40, 101], got ${inputShape.contentToString()}"
   }
   require(inputTensor.dataType()==DataType.FLOAT32){
    "TFLite input type mismatch: expected FLOAT32, got ${inputTensor.dataType()}"
   }
   val outputTensor=model!!.getOutputTensor(0)
   val outputShape=outputTensor.shape()
   require(outputShape.contentEquals(intArrayOf(1)) && outputTensor.dataType()==DataType.FLOAT32){
    "TFLite output mismatch: expected FLOAT32 [1] logit, got shape=${outputShape.contentToString()}, type=${outputTensor.dataType()}"
   }
   // Fresh chain per detection run: the shared service may restart the
   // listener after a wake stop (terminal only), and reusing stateful filters
   // would stack another 7 stages onto the voice-band gate each time.
   val filters=WakeWordFilters.create(rate.toDouble())
   if(stopRequested)return
   val min=AudioRecord.getMinBufferSize(rate,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);require(min>0)
   val rec=AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,rate,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,max(min,hop*4))
   audio=rec
   require(rec.state==AudioRecord.STATE_INITIALIZED)
   attachAudioEffects(rec.audioSessionId)
   if(stopRequested)return
   rec.startRecording()
   if(stopRequested){try{rec.stop()}catch(_:Exception){};return}
   running=true
   BadboyWakeWordBridge.update("listening",true)
   val pcm=ShortArray(hop)
   var detectionSuppressed=false
   while(running && !stopRequested){val n=rec.read(pcm,0,hop,AudioRecord.READ_BLOCKING);if(n<=0)error("AudioRecord read failed: $n")
    // Keep draining AudioRecord while Badboy speaks so its buffer cannot hold
    // stale echo, but never feed playback audio into the wake-word model.
    val suppress=BadboyWakeWordBridge.playbackGate.isSuppressed()
    if(suppress!=detectionSuppressed){detectionSuppressed=suppress;resetDetector()}
    if(suppress)continue
    var inputEnergy=0.0;var voiceBandEnergy=0.0
    for(i in 0 until n){var v=pcm[i]/32768f;inputEnergy+=v.toDouble()*v;filters.forEach{v=it.run(v)};voiceBandEnergy+=v.toDouble()*v;ring[pos]=v;pos=(pos+1)%size}
    filled=min(size,filled+n)
    val voiceBandFraction=voiceBandEnergy/inputEnergy.coerceAtLeast(1e-12)
    if(voiceBandFraction<0.15){streak=0;continue}
    if(filled==size)infer()
   }
  }catch(e:Exception){
   if(!stopRequested){
    running=false
    BadboyWakeWordBridge.update("error",false,e.message?: "Wake word service failed")
    stopSelf()
   }
  }
  finally{running=false;try{audio?.stop()}catch(_:Exception){};audio?.release();audio=null;releaseAudioEffects();model?.close();model=null}
 }
 private fun resetDetector(){
  ring.fill(0f);pos=0;filled=0;last=0L;streak=0;ema=0.0
  filters.forEach{it.reset()}
 }
 private fun infer(){
  if(BadboyWakeWordBridge.playbackGate.isSuppressed()){resetDetector();return}
  val x=FloatArray(size);var peak=0f;var energy=0.0
  for(i in 0 until size){val v=ring[(pos+i)%size];x[i]=v;peak=max(peak,abs(v));energy+=v.toDouble()*v}
  if(20*log10(sqrt(energy/size).coerceAtLeast(1e-10)) < -55 || peak<1e-5f){streak=0;return}
  val gain=0.707f/peak;for(i in x.indices)x[i]*=gain
  val outputTensor=model!!.getOutputTensor(0)
  val output=ByteBuffer.allocateDirect(outputTensor.numBytes()).order(ByteOrder.nativeOrder())
  model!!.run(arrayOf(features(x)),output)
  output.rewind()
  val values=FloatArray(outputTensor.numElements()){output.float}
  val p=WakeWordOutput.logitToProbability(values[0])
  ema=.5*p+.5*ema
  if(ema>=threshold)streak++ else streak=0
  val now=System.currentTimeMillis()
  // Require three consecutive above-threshold model windows to reject brief transients.
  if(streak>=3 && now-last>=700){
   last=now;streak=0;running=false
   // Release microphone ownership before notifying JavaScript to start command recording.
   try{audio?.stop()}catch(_:Exception){}
   try{audio?.release()}catch(_:Exception){}
   audio=null
   BadboyWakeWordBridge.update("triggered",true)
   BadboyWakeWordBridge.detected(ema.toFloat())
   val saved=CombinedServiceState.load(this)
   if(saved.terminalRunning){
    val updated=saved.copy(wakeWordRunning=false)
    CombinedServiceState.save(this,updated)
    BadboyWakeWordBridge.terminalUpdated(updated)
    refreshNotification(updated)
   }else{
    CombinedServiceState.save(this,saved.copy(wakeWordRunning=false))
    stopSelf()
   }
  }
 }
 private fun features(x:FloatArray):Array<FloatArray>{
  val out=Array(40){FloatArray(101)};val win=FloatArray(400){i->(.5-.5*cos(2*PI*i/399)).toFloat()};val bank=melBank()
  for(t in 0..100){val re=DoubleArray(512);val im=DoubleArray(512);val start=t*160-200
   for(i in 0..399){val at=start+i;val sample=if(at in x.indices)x[at] else 0f;re[i]=sample.toDouble()*win[i].toDouble()}
   fft(re,im);val power=DoubleArray(257){k->(re[k]*re[k]+im[k]*im[k])/512}
   for(m in 0..39){var e=0.0;for(k in 0..256)e+=power[k]*bank[m][k];out[m][t]=ln(max(e,1e-10)).toFloat()}
  }
  for(m in 0..39){val mean=out[m].average().toFloat();for(t in 0..100)out[m][t]-=mean}
  return out
 }
 private fun melBank():Array<DoubleArray>{
  fun hzMel(h:Double)=2595*ln(1+h/700)/ln(10.0)
  fun melHz(m:Double)=700*(10.0.pow(m/2595)-1)
  val lo=hzMel(0.0);val hi=hzMel(8000.0);val bins=(0..41).map{floor((512+1)*melHz(lo+(hi-lo)*it/41)/rate).toInt().coerceIn(0,256)}
  return Array(40){m->DoubleArray(257){k->when{ k<bins[m]||k>bins[m+2]->0.0;k<bins[m+1]->(k-bins[m]).toDouble()/max(1,bins[m+1]-bins[m]);else->(bins[m+2]-k).toDouble()/max(1,bins[m+2]-bins[m+1])}}}
 }
 private fun fft(r:DoubleArray,v:DoubleArray){val n=r.size;var j=0
  for(i in 1 until n){var b=n shr 1;while((j and b)!=0){j=j xor b;b=b shr 1};j=j xor b;if(i<j){var z=r[i];r[i]=r[j];r[j]=z;z=v[i];v[i]=v[j];v[j]=z}}
  var len=2;while(len<=n){val a=-2*PI/len;val wr0=cos(a);val wi0=sin(a);var s=0
   while(s<n){var wr=1.0;var wi=0.0;for(k in 0 until len/2){val u=s+k;val q=u+len/2;val tr=r[q]*wr-v[q]*wi;val ti=r[q]*wi+v[q]*wr;r[q]=r[u]-tr;v[q]=v[u]-ti;r[u]+=tr;v[u]+=ti;val nw=wr*wr0-wi*wi0;wi=wr*wi0+wi*wr0;wr=nw};s+=len};len=len shl 1}
 }
 override fun onTaskRemoved(rootIntent: Intent?) {
  super.onTaskRemoved(rootIntent)
  // The user swiped the app away from recents. The service is START_STICKY
  // and this restart keeps background wake listening alive even on OEM
  // builds that stop foreground services when their task is removed.
  // Only restart when wake or terminal was actually running (saved state);
  // an explicit user stop stays stopped.
  runCatching {
   val saved = CombinedServiceState.load(this)
   if (saved.wakeWordRunning || saved.terminalRunning) {
    val restart = Intent(this, BadboyWakeWordService::class.java).setAction(ACTION_RESTORE_STATE)
    if (Build.VERSION.SDK_INT >= 26) startForegroundService(restart) else startService(restart)
   }
  }
 }
 override fun onDestroy(){
  stopRequested=true
  running=false
  try{audio?.stop()}catch(_:Exception){}
  val worker=workerThread
  if(worker!=null && worker!==Thread.currentThread()){
   try{worker.join(1500)}catch(_:InterruptedException){Thread.currentThread().interrupt()}
  }
  releaseWakeLock()
  workerThread=null
  super.onDestroy()
  if(BadboyWakeWordBridge.state!="error" && BadboyWakeWordBridge.state!="triggered")BadboyWakeWordBridge.stopped()
 }
 override fun onBind(intent:Intent?):IBinder?=null
}
private class Biquad(val b0:Double,val b1:Double,val b2:Double,val a1:Double,val a2:Double){
 var x1=0.0;var x2=0.0;var y1=0.0;var y2=0.0
 fun reset(){x1=0.0;x2=0.0;y1=0.0;y2=0.0}
 fun run(f:Float):Float{val x=f.toDouble();val y=b0*x+b1*x1+b2*x2-a1*y1-a2*y2;x2=x1;x1=x;y2=y1;y1=y;return y.toFloat()}
 companion object{
  fun hp(fc:Double,q:Double,fs:Double):Biquad{val w=2*PI*fc/fs;val c=cos(w);val a=sin(w)/(2*q);val d=1+a;return Biquad((1+c)/2/d,-(1+c)/d,(1+c)/2/d,-2*c/d,(1-a)/d)}
  fun notch(fc:Double,q:Double,fs:Double):Biquad{val w=2*PI*fc/fs;val c=cos(w);val a=sin(w)/(2*q);val d=1+a;return Biquad(1/d,-2*c/d,1/d,-2*c/d,(1-a)/d)}
  fun lp(fc:Double,q:Double,fs:Double):Biquad{val w=2*PI*fc/fs;val c=cos(w);val a=sin(w)/(2*q);val d=1+a;return Biquad((1-c)/2/d,(1-c)/d,(1-c)/2/d,-2*c/d,(1-a)/d)}
 }
}
