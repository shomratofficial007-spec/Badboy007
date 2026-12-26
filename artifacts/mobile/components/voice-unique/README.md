# Badboy Voice — Unique Rebuild

Completely new voice selection experience.  
No leftover text blocks, no old purple clone, no cloud-description paragraph.

## Design language
- **Void black** base (`#07070A`)
- **Electric mint** accent (`#00F5D4`)
- Gender tint: soft pink for female, cyan for male
- Living **VoiceOrb** + animated **WaveBars**
- Cards react to selection and preview state

## Structure
```
src/
  theme/tokens.ts          → colors, space, type, radius
  utils/voices.ts          → voice data + waveform shapes
  hooks/useVoiceEngine.ts  → selection / preview / download state
  components/
    WaveBars.tsx           → animated bars
    VoiceOrb.tsx           → pulsing gender-tinted orb
    VoiceCard.tsx          → single voice row
    BadboyVoiceScreen.tsx  → full screen
```

## Key differences from the old screen
1. No long “standard cloud voice / first play will download…” paragraph.
2. Orb + waveform give immediate feedback instead of a plain play button.
3. Gender filter chips instead of static section headers only.
4. “Now playing” pill in the header.
5. Download vs preview is the same control — icon changes by state.
6. Mute sample is a clean checkbox at the bottom.

## Usage
```tsx
import BadboyVoiceScreen from './BadboyVoiceScreen';

export default function App() {
  return <BadboyVoiceScreen />;
}
```

Standard Azure Neural voices (Nabanita, Ananya, Pradeep, Bashkar, Aria, Jenny, Guy, Amber).
