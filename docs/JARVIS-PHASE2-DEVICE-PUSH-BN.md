# Jarvis Phase 2 — আসল ডিভাইস Push সেটআপ গাইড (বাংলা)

এই গাইডটি Owner-এর জন্য। কোডে কোনো projectId, FCM/APNs key বা Worker secret হার্ডকোড করা নেই।

## বর্তমান আচরণ (কনফিগারেশন ছাড়াই)
- Worker cron (`*/15 * * * *`) owner-scoped `jarvis_pending_alerts`-এ deduplicated অ্যালার্ট জমা করে।
- অ্যাপ ফোরগ্রাউন্ড/খোলা অবস্থায় `GET /api/jarvis/alerts/pending` সেই অ্যালার্ট আনে, `JarvisAlertBanner` দেখায় এবং **`delivered_at` সেট করে**।
- আগে থেকে notification permission থাকলে alert id-অনুযায়ী একবার local notification দেখায়; dismiss করলে `POST /api/jarvis/alerts/:id/dismiss` হয়।
- Jarvis `off` বা `quiet` মোডে কোনো অ্যালার্ট, remote push বা local notification পাঠানো হয় না।
- `EXPO_PUSH_ENABLED` না থাকলে `tryExpoPushWithTickets` কোনো network call করে না; কোনো “push sent” দাবি করা হয় না।

## আসল রিমোট Expo Push চালু করার ধাপ
1. **EAS projectId**: `eas init` চালিয়ে প্রকল্পটিকে EAS-এ লিংক করুন, অথবা `artifacts/mobile/app.json`-এ `expo.extra.eas.projectId` বসান। `getJarvisEasProjectId()` এই মানটি পড়ে; না থাকলে Expo token নেওয়া হয় না।
2. **FCM / APNs credentials**: Android-এ Firebase Cloud Messaging (FCM) ও প্রয়োজনীয় `google-services.json`, iOS-এ APNs key/certificate সেট করুন (`eas credentials`)। Expo Go-তে SDK 53 থেকে Android remote push নেই — **development/production build** লাগবে।
3. **Worker secret**: `npx wrangler secret put EXPO_PUSH_ENABLED --config wrangler.json` → মান `true`। ঐচ্ছিক: `EXPO_ACCESS_TOKEN` (Expo access token) একইভাবে সেট করুন। কোনো secret source control-এ রাখবেন না।
4. **টোকেন রেজিস্ট্রেশন**: Jarvis চালু করার পর অ্যাপ notification permission চায়; permission পেলে EAS projectId থাকলে Expo push token নিয়ে `POST /api/jarvis/push-token`-এ পাঠায় (`jarvis_push_tokens`-এ owner-scoped upsert)।
5. **ডিভাইসে যাচাই**: development build ইনস্টল করুন → Owner Login → Jarvis Mode চালু → notification allow → `POST /api/jarvis/reminders` বা cron অ্যালার্ট → ডিভাইসে push আসা যাচাই করুন।

## `delivered_at` কখন সেট হয়
- Expo ticket `status: "ok"` মানে শুধু Expo সার্ভার recipient-এ পাঠাতে সম্মতি দিয়েছে; ডিভাইসে দেখা গেছে এমন নিশ্চয়তা নয়। তাই **`delivered_at` Expo success-এ সেট করা হয় না**।
- push attempt-এর মেটাডেটা শুধু `jarvis_pending_alerts.payload_json.push`-এ থাকে (`attemptedAt`, `ok`, `tickets` — কোনো device token নেই)।
- অ্যাপ `GET /api/jarvis/alerts/pending` করে অ্যালার্ট ফetch করলেই `delivered_at` সেট হয় এবং একই অ্যালার্ট দ্বিতীয়বার দেখানো হয় না।

## Settings
- **Settings > Jarvis Assistant**: Morning briefing enable, hour/minute, timezone (`Asia/Kolkata` ডিফল্ট) এবং deadline threshold (`12/24/48/72h`)। এগুলো `jarvis_routines.config_json`-এ owner-scopedভাবে সেভ হয়।
- **Routines**: `morning_briefing` ৩০ মিনিটের local window-এ একবার; `deadline_threshold` শুধু structured `agent_project_memory.deadline_at` কলাম পড়ে, ফ্রি-টেক্সট থেকে তারিখ মনগড়া করে না।
- **Sponsor / internal triggers**: `sponsor_reply_pending` শুধু `category='sponsor_reply_pending'` confirmed memory থেকে; `internal_skill_jobs`-এর failed জব শুধু ২৪ ঘণ্টার মধ্যে; দুটিই per-day dedupe হয়।
