# Badboy007 — কী কী পারে ও কীভাবে ব্যবহার করবেন

এই গাইডটি **Badboy AI** অ্যাপের ব্যবহারকারী ও Owner-এর জন্য লেখা। সহজ বাংলায়।

---

## Badboy007 কে?

Badboy007 (বা শুধু **Badboy**) হলো এই অ্যাপের নিজস্ব AI সহকারী।
একে Shomrat তৈরি ও কনফিগার করেছেন।
Owner Token দিয়ে লগইন করলে Badboy তোমাকে **বন্ধু** বলে সম্বোধন করে এবং বিশেষভাবে সাহায্য করে।

---

## Badboy কী কী পারে?

### ১. চ্যাট (টেক্সট + ভয়েস)
- টেক্সট দিয়ে কথা বলতে পারো
- মাইক্রোফোন চেপে ভয়েস দিয়ে কথা বলতে পারো
- বাংলাসহ ৬৪টি ভাষার ১০৩টি ভয়েস লোকেলে কথা বলতে পারে (যেমন বাংলা, ইংরেজি, হিন্দি, উর্দু, আরবি, চীনা, জাপানি, কোরিয়ান, রুশ, স্পেনিশ, ফ্রেঞ্চ, জার্মান)

### ২. "Hey Badboy" ওয়েক ওয়ার্ড
- অ্যাপ বন্ধ থাকলেও (ব্যাকগ্রাউন্ডে) **"Hey Badboy"** বললে সে জেগে ওঠে
- Android 8 বা তার উপরের ভার্সনে কাজ করে
- মাইক্রোফোন পারমিশন + ভয়েস কনসেন্ট লাগবে
- Settings > Voice & Device থেকে চালু/বন্ধ করা যায়

### ৩. ফ্লোটিং বাবল (Jarvis)
- অন্য অ্যাপ ব্যবহার করার সময়ও একটা ছোট বাবল ভাসতে পারে
- বাবলে দেখায়: শুনছি… / ভাবছি… / বলছি…
- বাবল থেকে কথোপকথন বন্ধ বা লুকানো যায়
- Overlay পারমিশন দিতে হয়

### ৩.১ Jarvis প্র্যাকটিভ অ্যালার্ট (Phase 2)
- Jarvis বন্ধ বা Quiet না থাকলে Worker নির্ধারিত সময়ে সকালের briefing, নির্দিষ্ট `deadline_at` সময়ের আগের deadline, স্পষ্টভাবে চিহ্নিত sponsor follow-up এবং ব্যর্থ জবের অ্যালার্ট জমা করে
- অ্যাপ খুললে/ফোরগ্রাউন্ডে এলে `JarvisAlertBanner` অ্যালার্ট দেখায়; অনুমতি আগে থেকেই থাকলে একই alert id-এর জন্য একবার local notification দেখায়; বন্ধ করলে Worker-এ dismiss হয়
- Settings > Jarvis Assistant থেকে সকালের briefing সময়/সময়সীমা ও deadline threshold (১২/২৪/৪৮/৭২ ঘণ্টা) বদলানো যায়
- রিমোট Push চালু হতে হলে Owner-কে EAS projectId, FCM/APNs, Worker-এ `EXPO_PUSH_ENABLED=true` (ঐচ্ছিক `EXPO_ACCESS_TOKEN`) সেট করতে হবে; সেট না থাকলে শুধু ইন-অ্যাপ/local fallback কাজ করে। বিস্তারিত: [`JARVIS-PHASE2-DEVICE-PUSH-BN.md`](./JARVIS-PHASE2-DEVICE-PUSH-BN.md)

### ৩.২ Jarvis ভয়েস-ফার্স্ট (Phase 3)
- **Barge-in**: Jarvis উত্তর বলার সময় "Hey Badboy" বললে playback থামিয়ে শুনতে শুরু করে (ডিফল্টে চালু)। Echo/self-trigger কমাতে প্রকৃত মাইক্রোফোন speech onset (native energy/voice-band ও JS VAD/metering), confidence ও cooldown যাচাই হয়; Settings-এ **Recording / Meeting Mode** চালু থাকলে বাধা দেয় না (এটি তুমি নিজে চালু/বন্ধ করো — OS call/meeting auto-detection এই অ্যাপে নেই)
- **বাবল মাইক**: ফ্লোটিং বাবলের মাইক বাটনে চাপলে `badboyai://jarvis?action=listen` deep link দিয়ে playback থেমে ভয়েস শোনা শুরু হয়
- **Jarvis ভয়েস ভাষা**: Settings > Voice & Device-এ `auto` (আগের chat voice language অনুসরণ করে), বাংলা, English বা हिन्दी বেছে নেওয়া যায়। हिन्दी STT/TTS ডিভাইস/প্রদানকারীর সমর্থনের উপর নির্ভরশীল — না থাকলে সার্ভার transcription পথ ব্যবহার হয়
- **Speak Alerts**: চালু থাকলে শুধু `ambient` মোডে নতুন অ্যালার্ট জোরে পড়ে (ডিফল্টে বন্ধ)। অ্যালার্ট delivery-র একটিমাত্র shared পথ (banner + Jarvis Mode একই fetch/dedupe) থেকে পড়ে, তাই একই alert id দুইবার পড়ে না; তুমি কথা বলছো/ডিক্টেট করছো অথবা Recording/Meeting Mode চালু থাকলে চুপ থাকে। অন্য কোনো উত্তর তখন চলছে থাকলে সারাংশটি queue-তে থেকে playback শেষ হলে পড়ে — চলমান উত্তর কাটে না
- **Foreground Listening**: অ্যাপ foreground-এ থাকা অবস্থায় Jarvis `listening` মোড + এই setting চালু থাকলে Chat screen-এর hands-free live voice লুপ চালু থাকে; mode/setting বদলালে, অ্যাপ background-এ গেলে বা তুমি stop করলে থেমে যায় (ডিফল্টে বন্ধ; Android battery/doze সীমাবদ্ধতা প্রযোজ্য)
- **উচ্চারণ অভিধান**: Settings > Voice & Device-এ ছোট JSON map (যেমন `{"Badboy":"ব্যাডবয়"}`) দিলে TTS বলার আগে সেই লেখা বদলে যায়
- **একীভূত রাউটিং**: Main Chat ও Developer Mode — দুটোতেই টাইপ করা লেখা ও ভয়েস transcript আগে Jarvis answer router-এ যায়; `no_route` বা router ব্যর্থ হলে আগের সাধারণ chat পথে চলে। Side-effecting/অনুমোদন-প্রয়োজনীয় skill কখনো নিজে থেকে চলে না — Owner & user অনুমোদন লাগে
- **Notification tap**: Jarvis অ্যালার্ট notification-এ চাপলে Jarvis Mode-এ সেই নির্দিষ্ট অ্যালার্ট ফোকাস হয়ে খোলে
- **সৎ সীমাবদ্ধতা**: Android-এ OS-level automatic recording/meeting শনাক্তকরণ এখনো নেই — Recording/Meeting Mode settings থেকে তুমি নিজে চালু করো। ইউজার কথা বলছেন কিনা সেটা অ্যাপের আসল voice session/dictation অবস্থা থেকে জানা হয়

### ৪. কথা বলা (TTS)
- Badboy তার উত্তর জোরে পড়ে শোনাতে পারে
- Settings > Voice & Device থেকে ভয়েস বেছে নিতে পারো
- **"শুনুন"** বাটন শুধু তখনই দেখাবে যখন Settings > Voice & Device-এ Voice Output চালু আছে এবং Badboy-এর উত্তরে খালি নয় এমন লেখা আছে; ইউজারের নিজের মেসেজে "শুনুন" বাটন থাকে না
- Auto-speak ডিফল্টে বন্ধ থাকে

### ৫. মেমোরি
- কথোপকথন ও Owner-এর অনুমোদিত নোট/প্রজেক্ট মনে রাখে
- তথ্য শুধু Owner অ্যাকাউন্টের সাথে যুক্ত থাকে
- অন্য ইউজারের সাথে শেয়ার হয় না

### ৬. ডেভেলপার মোড
- কোড লেখা, ফিচার প্ল্যান করা, টেস্ট ও পুল রিকোয়েস্ট প্রস্তুত করতে সাহায্য করে
- নিজে থেকে ডিপ্লয় বা মার্জ করে না

### ৭. দৈনন্দিন কাজ (অনুমোদিত)
- YouTube-এ গান খোঁজা
- Chrome, Gmail, Maps, WhatsApp, Telegram খোলা
- Wi-Fi / Bluetooth / সাউন্ড সেটিংস খোলা
- রিমাইন্ডার ও ক্যালেন্ডার ড্রাফট তৈরি
- লাইভ ওয়েব সার্চ

### ৮. ক্যাপাবিলিটি (ঐচ্ছিক / opt-in) ও ১২টি Internal Skill
- Settings থেকে চ্যাটের জন্য ক্যাপাবিলিটি টুল চালু করা যায়; ডিফল্টে বন্ধ থাকে
- চ্যাট সংরক্ষিত ক্যাপাবিলিটি দেখাতে পারে এবং শুধু একটি স্পষ্টভাবে বেছে নেওয়া read-only operation চালাতে পারে
- লেখা (write) operation, side-effecting ধাপ এবং connected MCP টুলের জন্য Capabilities স্ক্রিনে আলাদা action ও Owner & user অনুমোদন লাগে; চ্যাট নিজে থেকে সেগুলো চালায় না
- Capabilities স্ক্রিনে ১২টি প্রথম পক্ষের **Internal skill** দেখা যায় — প্রতিটির ঝুঁকি (read_only / side_effect / high_privilege), Owner & user অনুমোদন লাগবে কিনা, configured/unconfigured অবস্থা, টুল সংখ্যা এবং একটি চালু/বন্ধ (toggle) বাটন থাকে
- Internal skill-এর read-only কাজ বেছে নিলে অনুমোদন ছাড়াই চলে; side-effecting বা high-privilege কাজ সবসময় Owner & user অনুমোদন চায়
- Image & Video Generation এবং Session & Worktree Management ডিফল্টে **unconfigured** থাকে — Owner Worker-এ নির্দিষ্ট সেটিং দিলে তবেই চালু হয়; আগে থেকে বানানো configured/connected capability আগের মতোই কাজ করে
- Device-নির্ভর কাজ (ব্রাউজার, ডিভাইস ফাইল, মিনি-অ্যাপ, পেট, প্যাকেজ পরিদর্শন) লগইন করা অ্যাপ চালু থাকলে নিরাপদ Worker↔device ব্রিজ দিয়ে চলে; ডিভাইস না থাকলে সৎভাবে ব্যর্থতা জানায়, ভুয়া সফলতা দেখায় না
- সমর্থন না করা MCP/OpenAPI রূপান্তর ব্যর্থতা সৎভাবে জানানো হয়, ভুয়া synthesized skill হিসেবে সেভ করা হয় না

### ৯. বিল্ট-ইন অটো-স্কিল (১২টি ক্যাপাবিলিটি ক্যাটাগরি)
- Main Chat ও Developer Mode-এ ১২টি ক্যাপাবিলিটি ক্যাটাগরি স্বয়ংক্রিয় auto-skill হিসেবে কাজ করে: File Management, Web & Information Gathering, Image & Video Generation, Browser Control, Mini-App Development, Reverse Engineering, Pet Pack, Language Translation, UI Design, Content Classification, Sub-agent এবং Session & Worktree Management
- প্রতিটি ক্যাটাগরির জন্য Badboy-র নিজস্ব প্রথম পক্ষের internal skill আছে; কোনো external MCP বা third-party extension ডাউনলোড/ইনস্টল করা লাগে না (চাইলে আলাদাভাবে connected MCP/OpenAPI adapter যোগ করা যায়)
- Side-effecting বা high-privilege কাজে Owner & user অনুমোদন লাগে; চ্যাট নিজে থেকে write বা MCP/internal side-effecting action চালায় না
- Reverse Engineering (`extension_rea`) আলাদাভাবে bundled/downloaded/auto-installed নয় — Badboy-র নিজস্ব internal `reverse_engineering` skill (Worker static analyzer + ডিভাইস স্যান্ডবক্স পরিদর্শন) ব্যবহার হয়; আসল টুল ফলাফল ছাড়া কখনো APK/ফাইল বিশ্লেষণ হয়েছে বলে দাবি করে না
- চালু/বন্ধ করতে Capabilities স্ক্রিনের Internal skills তালিকার toggle ব্যবহার করা যায়; বন্ধ/unconfigured skill চললে সৎভাবে কারণ জানায়

### ১০. স্ক্রিন অ্যাওয়ারনেস
- Android Accessibility সেটিংসে চালু করলে স্ক্রিনের লেখা পড়তে পারে
- শুধু তখনই কাজ করে যখন ইউজার নিজে চালু করে

---

## Settings কোথায়?

**Settings > Voice & Device** এ যাও:

- ভয়েস কনসেন্ট
- মাইক্রোফোন চালু/বন্ধ
- ভয়েস আউটপুট
- Auto-speak
- Wake Word (Hey Badboy)
- Floating Assistant
- Jarvis Barge-in, Speak Alerts, Foreground Listening ও Jarvis ভয়েস ভাষা

---

## Owner (বন্ধু) হিসেবে বিশেষ কথা

- Owner Token দিয়ে লগইন করলে Badboy তোমাকে **বন্ধু** বলে ডাকে
- তোমার প্রশ্নের উত্তর যথাসম্ভব সঠিক ও সৎভাবে দেয়
- মনগড়া বা ভুল তথ্য দেয় না
- সাধারণ ইউজারকে Owner-এর মতো বিশেষ সুবিধা দেয় না

---

## সাধারণ সমস্যা ও সমাধান

| সমস্যা | সম্ভাব্য সমাধান |
|--------|------------------|
| Hey Badboy শুনছে না | Settings এ Wake Word চালু আছে কিনা দেখো, মাইক্রোফোন পারমিশন দাও, Battery unrestricted করো |
| ভয়েস ট্রান্সক্রাইপ হচ্ছে না | ইন্টারনেট চেক করো, Retry বাটন চাপো |
| Floating bubble দেখা যাচ্ছে না | Overlay / Display over other apps পারমিশন দাও |
| কথা বলছে না | Settings > Voice & Device এ Voice Output চালু আছে কিনা দেখো |

---

## গুরুত্বপূর্ণ নোট (Owner mandate)

- Badboy কখনো মনগড়া কথা বলে না
- যে ফিচার তালিকায় নেই, সেটা সে পারে না বলে ধরে নেওয়া উচিত
- কোনো কাজ সত্যি হয়েছে কিনা জিজ্ঞাসা করলে সে সৎভাবে জানাবে
- **নতুন কোনো ফিচার যোগ হলে** সেই একই PR-এ `docs/AI-SUMMARY.md` এবং প্রয়োজনে এই গাইড (`docs/USER-CAPABILITIES-BN.md`) আপডেট করতেই হবে। পরে আলাদা ডকুমেন্টেশন PR করা যাবে না।
- Owner-এর হার্ড রুলগুলো কেউ দুর্বল বা মুছে ফেলতে পারবে না। পরিবর্তনের জন্য Owner-এর স্পষ্ট অনুমতি লাগবে।

---

*এই গাইডটি `docs/AI-SUMMARY.md` এর সাথে সামঞ্জস্য রেখে লেখা। নতুন ফিচার যোগ হলে দুটোই একই PR-এ আপডেট করতে হবে।*


## Internal skills D1 auto-sync

Owner-authenticated রিকোয়েস্টে internal skills D1 (`ai_skills`) এ অটো-সিঙ্ক হয়। `registry.ts`-এ নতুন স্কিল যোগ করলে পরের সিঙ্কে প্রতিটি owner-এর জন্য মেটাডেটা সারি তৈরি হয়; endpoint/key D1-এ রাখা হয় না।
