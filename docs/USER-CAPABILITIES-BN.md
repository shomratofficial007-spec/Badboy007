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
- বাংলাসহ ৬৪টি ভাষার ১০৩টি ভয়েস লোকেল সাপোর্ট করে
- সার্ভার চ্যাট Badboy-এর নিজস্ব ফাস্ট ইঞ্জিন ব্যবহার করে; এক কী ব্যস্ত থাকলে অন্য কী দিয়ে উত্তর আসে

### ২. ভয়েস ইনপুট
- মাইক্রোফোন বাটন চেপে কথা বলো
- **"Hey Badboy"** ওয়েক ওয়ার্ড (অফলাইন, Android 8+, মাইক্রোফোন পারমিশন লাগে)
- Live Voice Conversation-এ বারবার শুনতে থাকে যতক্ষণ না তুমি থামাও
- ক্লাউড ট্রান্সক্রিপশন ব্যর্থ হলে Retry বাটন দেখায়

### ৩. ফ্লোটিং বাবল (Jarvis)
- Overlay পারমিশন থাকলে অন্য অ্যাপের উপরে ছোট বাবল ভাসে
- শুনছে / ভাবছে / বলছে স্ট্যাটাস দেখায়
- বাবল থেকে কথোপকথন বন্ধ বা বাবল লুকানো যায়

### ৪. ভয়েস আউটপুট
- উত্তর জোরে পড়ে শোনাতে পারে
- Settings > Voice & Device থেকে ভয়েস বেছে নাও
- Auto-speak নতুন ইনস্টলে ডিফল্টে বন্ধ
- প্রতি-মেসেজ **"শুনুন"** বাটন শুধু Voice Output চালু ও উত্তরে টেক্সট থাকলে দেখায়

### ৫. মেমোরি
- কথোপকথন ও Owner-অনুমোদিত নোট/প্রজেক্ট সার্ভারে ব্যক্তিগত থাকে
- অ্যাটাচমেন্ট নিয়ে আলোচনা করা যায়
- অন্য ইউজারের সাথে শেয়ার হয় না

### ৬. ডেভেলপার মোড
- Badboy Native ইঞ্জিন ফিচার প্ল্যান, কোড, টেস্ট ও PR প্রস্তুতিতে সাহায্য করে
- নিজে মার্জ বা প্রোডাকশন ডিপ্লয় করে না

### ৭. Capabilities ও ১২টি Internal skills
- Settings থেকে capability টুল চালু করা যায় (ডিফল্টে বন্ধ)
- Capabilities স্ক্রিনে ১২টি first-party internal skill: File Management, Web & Information Gathering, Image & Video Generation, Browser Control, Mini-App Development, Reverse Engineering, Pet Pack, Language Translation, UI Design, Content Classification, Sub-agent, Session & Worktree Management
- রিস্ক, অনুমোদন প্রয়োজন, configured/unconfigured, টুল সংখ্যা ও Owner ও user toggle দেখায়
- read-only অপারেশন সিলেক্ট করে চালানো যায়; side-effecting / high-privilege টুলে সবসময় Owner ও user অনুমোদন লাগে
- Device-only টুল authenticated Worker↔device job bridge দিয়ে চলে; ডিভাইস না থাকলে সৎভাবে fail করে

### ৮. দৈনন্দিন কাজ (শুধু অনুমোদিত)
- YouTube-এ গান সার্চ খোলা
- অনুমোদিত অ্যাপ (Chrome, Gmail, Maps, WhatsApp, Telegram) খোলা
- Wi-Fi / Bluetooth / Sound / App settings খোলা
- লোকাল রিমাইন্ডার ও ক্যালেন্ডার ড্রাফট
- লাইভ ওয়েব সার্চ

### ৯. স্ক্রিন অ্যাওয়ারনেস
- Android accessibility সেটিংসে চালু থাকলে দৃশ্যমান স্ক্রিন টেক্সট পড়তে পারে

### ১০. ইন্টিগ্রেশন
- Home Assistant, Slack, Discord — শুধু Owner সার্ভারে কনফিগ করলে কাজ করে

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


## Internal skills D1 auto-sync

Owner-authenticated রিকোয়েস্টে internal skills D1 (`ai_skills`) এ অটো-সিঙ্ক হয়। `registry.ts`-এ নতুন স্কিল যোগ করলে পরের সিঙ্কে প্রতিটি owner-এর জন্য মেটাডেটা সারি তৈরি হয়; endpoint/key D1-এ রাখা হয় না।
