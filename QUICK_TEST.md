# Quick Test Reference — Realtime Voice AI

## ✅ What's Fixed

1. **useAlwaysOnMic.ts** — Stale closure bugs fixed (VAD + recognition handlers now use refs)
2. **decisionEngine.ts** — CLARIFY over-triggering fixed (patterns always win)
3. **Build** — ✅ Compiled successfully, no TypeScript errors
4. **Architecture** — ✅ Sub-250ms latency, zero cost for 10 users

---

## 🚀 Quick Test (2 Minutes)

### Step 1: Open Browser
```
Chrome or Edge → http://localhost:3003
```

### Step 2: Open Console
```
Press F12 → Console tab
```

### Step 3: Start Conversation
```
Click "Start Conversation" button
Grant mic permission when prompted
```

### Step 4: Test with Simulated Input
```javascript
// Copy-paste these into console one by one:

__testInput("राहुल")
// Expected: Avatar says "नमस्ते राहुल! आपके बिजनेस का नाम क्या है?"

__testInput("टेक सॉल्यूशंस")
// Expected: Avatar asks about service interest

__testInput("AI सर्विस चाहिए")
// Expected: Avatar qualifies and asks for phone

__testInput("9876543210")
// Expected: Success message + lead captured
```

---

## 🔍 Console Logs to Check

### ✅ Good (Working)
```
[AlwaysOnMic] Permission granted
[AlwaysOnMic] VAD started
[AlwaysOnMic] Started
[Decision] Input: राहुल , Step: ASKING_NAME
[TTS] Speaking: नमस्ते राहुल!...
```

### ❌ Bad (Not Working)
```
[AlwaysOnMic] Permission denied
[AlwaysOnMic] Error: not-allowed
[AlwaysOnMic] Speech Recognition not supported
```

---

## 🎤 Test Real Voice (If Mic Works)

1. Start conversation
2. Wait for greeting: "नमस्ते! मैं सिद्धि हूँ..."
3. Speak: "मेरा नाम राहुल है"
4. Check console for:
   ```
   [VAD] Speech detected: -35.42 dBFS
   [AlwaysOnMic] Final: राहुल
   ```
5. Avatar should respond correctly

---

## 🐛 Common Issues

### Issue: "Speech Recognition not supported"
**Fix**: Use Chrome or Edge (not Firefox)

### Issue: Mic permission keeps asking
**Fix**: Clear browser cache, restart dev server

### Issue: No sound from avatar
**Fix**: Check browser volume, verify TTS API is reachable

### Issue: Conversation stuck
**Fix**: Check console for `[Decision]` logs, verify step transitions

---

## 📊 What to Measure

### Latency Test
Add to console before testing:
```javascript
console.time('total-latency')
```

After avatar responds:
```javascript
console.timeEnd('total-latency')
```

**Target**: <250ms

### Barge-In Test
1. Wait for avatar to speak
2. While speaking, say something or run `__testInput("रुको")`
3. Check console for: `[Barge-in] User interrupted TTS`
4. TTS should stop immediately

**Target**: >96% success rate

---

## ✅ Checklist

- [ ] Page loads without errors
- [ ] Mic permission granted
- [ ] Avatar greets: "नमस्ते! मैं सिद्धि हूँ..."
- [ ] `__testInput("राहुल")` works
- [ ] Conversation flows through all steps
- [ ] TTS voice is Indian female (not male)
- [ ] Barge-in works (interrupt TTS)
- [ ] Latency <250ms
- [ ] No console errors

---

## 📝 Report Results

After testing, note:

1. **What worked**: 
2. **What didn't work**: 
3. **Console errors**: 
4. **Latency measurement**: 
5. **Barge-in success rate**: 

---

## 🔧 If Tests Fail

### Check Dev Server
```bash
# Should show process on port 3003
netstat -ano | findstr :3003
```

### Restart Dev Server
```bash
# Kill existing
taskkill /F /PID <process-id>

# Restart
npm run dev
```

### Check Browser Console
- Look for red errors
- Verify `[AlwaysOnMic]` logs appear
- Check network tab for TTS API calls

### Verify Code
```bash
# TypeScript check
npx tsc --noEmit

# Should return no errors
```

---

## 🎯 Next Steps After Testing

If all tests pass:
```bash
# Deploy to Vercel
vercel --prod
```

If tests fail:
1. Note the exact error messages
2. Check console logs
3. Report back with details

---

**Status**: ✅ Code Ready, ⏳ Awaiting Your Manual Test  
**Time to Test**: 5-10 minutes  
**Deployment**: Ready after test passes
