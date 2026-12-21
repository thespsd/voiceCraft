# VoiceCraft

[Start practicing](https://the-spsd.github.io/VoiceCraft/) · This repository maintains the unified app. The former spoken-english-coach site redirects here.

Choose a practice language above the daily goal. American English includes a full pronunciation course. Other languages use starter phrases, custom lists and AI lessons. Download on-device recognition models in language settings where the browser offers them. Voice playback depends on installed device voices. AI services still require connectivity. Each transcript match or self-rating counts once toward five daily attempts. Scores and preferences stay in this browser.

For local practice transcription, select **Download Whisper** and then **Use language**. VoiceCraft runs [Whisper Tiny](https://huggingface.co/Xenova/whisper-tiny) in a browser worker using Transformers.js. The multilingual weights are about 41 MB plus runtime and tokenizer files. A network connection is needed to load the app and any missing assets. Browser storage eviction may trigger a new download. Whisper transcribes speech, while word matching compares transcripts to practice phrases. Neither measures individual speech sounds. Chat uses typed input in Whisper mode.

Select **AI** and choose a provider and model. Use **Test**, then **Save**. Green indicates a successful reply this session. Gray indicates an unchecked or disconnected model. Opening the app does not send a test request.

VoiceCraft uses your chosen provider for scenario lessons, pronunciation tips and chat. Gemini also receives recorded audio for separate feedback. Other providers receive text only. Treat generated advice as an estimate.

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
