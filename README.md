# VoiceCraft

[Start practicing](https://the-spsd.github.io/VoiceCraft/) · This repository maintains the unified app. The former spoken-english-coach site redirects here.

Daily practice rotates through unfinished American English drills. Each transcript match or self-rating counts once toward five daily attempts. Scores and preferences stay in this browser.

AI Setup connects a provider for scenario lessons, pronunciation tips and chat. Gemini also receives recorded audio for separate feedback. Other providers receive text only. Treat generated advice as an estimate.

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
