# Badboy007 — কী কী পারে ও কীভাবে ব্যবহার করবেন

এই গাইডটি **Badboy AI** অ্যাপের ব্যবহারকারীদের জন্য।

## Internal skills D1 auto-sync (মালিকানাধীন)

Internal skills Owner-authenticated রিকোয়েস্টে D1 (`ai_skills`) এ অটো-সিঙ্ক হয়। `registry.ts` এ নতুন স্কিল যোগ করলে পরের সিঙ্কে প্রতিটি owner-এর জন্য সারি তৈরি হয়। মাইগ্রেশন শুধু স্কিমা; ম্যানুয়াল INSERT নেই। `ai_skills` শুধু মেটাডেটা রাখে; endpoint/key owner কনফিগে থাকে, `metadata_json` এ নয়। চালু/বন্ধ `internal_skill_settings` এই থাকে।

*(সম্পূর্ণ গাইডের বাকি অংশ মূল `main` শাখার সাথে একই; এই PR শুধু উপরের নোট যোগ করে। বিস্তারিত ইংরেজি: `docs/SKILLS-AND-MCP-CATALOG.md` ও `docs/D1-INTERNAL-SKILLS-SYNC.md`।)*
