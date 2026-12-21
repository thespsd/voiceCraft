# Contributing to voiceCraft

## Development

voiceCraft is a zero-build static PWA. Open `index.html` through a local HTTP server.

```powershell
python -m http.server 8080
```

Then open `http://localhost:8080`.

## Pull requests

- Create a focused branch from `main`.
- Keep changes responsive, accessible, and compatible with mobile browsers.
- Run `node --check app.js` before submitting.
- Do not commit API keys or personal recordings.
- Describe tested browsers and microphone behavior in the pull request.
