# VoiceCraft

[Start practicing](https://the-spsd.github.io/VoiceCraft/) · This repository maintains the unified app. The former spoken-english-coach site redirects here.

Choose a practice language above the daily goal. American English includes a full pronunciation course. Other languages use starter phrases, custom lists and AI lessons. Download on-device recognition models in language settings where the browser offers them. Voice playback depends on installed device voices. AI services still require connectivity. Set a goal of 3, 5, 10 or 15 scored attempts per day. Scores and preferences stay in this browser.

## Practice tools

### American English readers

Select **English (United States)**, then tap the speaker in the top bar. Choose **American · 20**, browse 11 women’s voices and 9 men’s voices, and use the arrows to compare samples. **Gentle** lowers speed and volume, **Soft** lowers volume only, and **Natural** plays at the base speed and volume. **Device voices** keeps the browser’s built-in voices available.

The included previews are synthetic samples generated with [Kokoro-82M](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX). **Load & use voice** loads the shared model (about 92 MB), runtime and the selected voice from Hugging Face and jsDelivr. Speech synthesis runs in a browser worker using [kokoro-js](https://www.npmjs.com/package/kokoro-js). It needs no API key. Browser caching and synthesis speed depend on the device. If a reader fails to load, VoiceCraft tries your device voice.

### Speaking and listening

- **Listening** plays five rounds with replay and slow playback. English, French, Spanish, German and Hindi include curated sound contrasts. Other languages use words from your practice library. Missed words become a speaking exercise.
- **Role-play** offers guided replies and optional AI conversations. The café, interview and meeting scripts are in English. Other starter languages include situation prompts. In AI mode, type or dictate three replies, then practice suggested wording. Review dictated text before sending it.
- **Review** schedules scored phrases below 85% for today. Successful reviews increase the interval to 1, 3, 7, 14 and 30 days. The browser holds up to 150 recent review entries per language, including phrase text. Resetting progress clears the review schedule but keeps My List.
- **Open mirror** previews your camera locally. VoiceCraft does not save or upload video. The preview stops when you finish a take, leave the lesson or hide the page. Record a phrase twice to compare your first and latest takes while the phrase is open.
- **Progress** shows the last seven days and a rolling average of up to 25 attempts. Earlier versions kept only 25 scores. Totals start from the available history and daily count.

For local practice transcription, select **Download Whisper** and then **Use language**. VoiceCraft runs [Whisper Tiny](https://huggingface.co/Xenova/whisper-tiny) in a browser worker using Transformers.js. The multilingual weights are about 41 MB plus runtime and tokenizer files. A network connection is needed to load the app and any missing assets. Browser storage eviction may trigger a new download. Whisper transcribes speech, while word matching compares transcripts to practice phrases. Neither measures individual speech sounds. Chat uses typed input in Whisper mode.

Select **AI** and choose a provider and model. Use **Test**, then **Save**. Green indicates a successful reply this session. Gray indicates an unchecked or disconnected model. Opening the app does not send a test request.

VoiceCraft uses your chosen provider for scenario lessons, pronunciation tips and chat. Gemini also receives recorded audio for separate feedback. Other providers receive text only. Treat generated advice as an estimate.

## Run locally

Use any static server:

```powershell
python -m http.server 8080
```

Open `http://localhost:8080`.

Run `node --test tests/studio.test.js` to check word alignment, scheduling, and progress migration.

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
