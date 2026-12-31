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
- বাংলাসহ ৬৪টি ভাষার ১০৩টি ভয়েস লোকেল সাপোর্ট
- সার্ভার চ্যাট Badboy-এর নিজস্ব ফাস্ট ইঞ্জিন ব্যবহার করে

### ২. ভয়েস ইনপুট
- মাইক্রোফোন বাটন
- **Hey Badboy** ওয়েক ওয়ার্ড (অফলাইন, Android 8+)
- Live Voice Conversation

### ৩. ফ্লোটিং বাবল (Jarvis)
- Overlay পারমিশন থাকলে অন্য অ্যাপের উপরে বাবল
- শুনছে / ভাবছে / বলছে স্ট্যাটাস

### ৪. ভয়েস আউটপুট
- উত্তর জোরে পড়ে শোনাতে পারে
- Settings > Voice & Device থেকে নিয়ন্ত্রণ

### ৫. মেমোরি
- কথোপকথন ও Owner-অনুমোদিত নোট সার্ভারে ব্যক্তিগত

### ৬. ডেভেলপার মোড
- ফিচার প্ল্যান, কোড, টেস্ট ও PR সাহায্য (মার্জ/ডিপ্লয় করে না)

### ৭. Capabilities ও ১২টি Internal skills
- Settings থেকে চালু করা যায়
- ১২টি first-party internal skill: File Management, Web & Information, Image/Video, Browser, Mini-App, Reverse Engineering, Pet Pack, Translation, UI Design, Content Classification, Sub-agent, Session & Worktree
- রিস্ক, অনুমোদন, configured স্ট্যাটাস ও toggle দেখায়
- side-effect / high-privilege টুলে Owner ও user অনুমোদন লাগে

### Internal skills D1 auto-sync (মালিকানাধীন)

Internal skills Owner-authenticated রিকোয়েস্টে D1 (`ai_skills`) এ অটো-সিঙ্ক হয়। `registry.ts` এ নতুন স্কিল যোগ করলে পরের সিঙ্কে প্রতিটি owner-এর জন্য সারি তৈরি হয়। মাইগ্রেশন শুধু স্কিমা; ম্যানুয়াল INSERT নেই। `ai_skills` শুধু মেটাডেটা রাখে; endpoint/key owner কনফিগে থাকে, `metadata_json` এ নয়। চালু/বন্ধ `internal_skill_settings` এই থাকে।

### ৮. দৈনন্দিন কাজ (অনুমোদিত)
- YouTube সার্চ, অনুমোদিত অ্যাপ খোলা, Wi-Fi/Bluetooth সেটিংস, রিমাইন্ডার, ওয়েব সার্চ

### ৯. স্ক্রিন অ্যাওয়ারনেস
- Accessibility চালু থাকলে দৃশ্যমান টেক্সট পড়তে পারে

### ১০. ইন্টিগ্রেশন
- Home Assistant, Slack, Discord — Owner সার্ভারে কনফিগ করলে

---

## Settings

**Settings > Voice & Device**
- ভয়েস কনসেন্ট
- মাইক্রোফোন চালু/বন্ধ
- ভয়েস আউটপুট
- Auto-speak
- Wake Word (Hey Badboy)
- Floating Assistant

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
