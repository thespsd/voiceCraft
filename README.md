# VoiceCraft — Personal Spoken English & American Accent Coach

A mobile-first, zero-dependency Progressive Web App (PWA) designed to help Indian English speakers master an American English accent.

## Features
- **Indian → American Accent Drills:** Targeted practice for Flap T (`water → wah-der`), V vs. W separation, American bunched R, TH airflow (`/θ/` & `/ð/`), vowel glides (`/oʊ/`, `/eɪ/`), open `/ɑː/`, and US word stress.
- **US Coach Voice (`en-US`):** Listen at `1.0x` normal speed or `0.75x` slow speed.
- **Dual Mic Modes:** `🇮🇳→🇺🇸 Guide` (`en-IN` recognition for accurate Indian-accent understanding) and `🇺🇸 Strict US` (`en-US` recognition).
- **AI Pronunciation Coach (Optional):** Add your own Gemini API key in `✨ AI Setup` (stored locally in your browser) to get BoldVoice-style acoustic feedback on your voice recordings.
- **Shadowing, Free Speak & Custom List:** Track WPM pace, filler words, daily streaks, and your own custom phrases.

## Run locally

Use any static server:

```powershell
python -m http.server 8080
```

Open `http://localhost:8080`.

## Features

- American English drills with individual word playback
- Speech recognition and score feedback
- Missed-word repeat practice
- AI phrase generation and live word coaching
- Custom practice phrases
- Dark and light themes
- GitHub Pages deployment

AI API keys are stored only in browser local storage. Never commit API keys or personal recordings.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Pull requests run JavaScript syntax validation through GitHub Actions.
