// Load the speech runtime only after the learner opts into local transcription.
let model;
async function loadModel() {
  const { pipeline, env } = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js");
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.backends.onnx.wasm.numThreads = 1;
  const sizes = new Map();
  return pipeline("automatic-speech-recognition", "Xenova/whisper-tiny", {
    dtype: "q8", device: "wasm",
    progress_callback(event) {
      if (event.status !== "progress") return;
      sizes.set(event.file, event.loaded);
      const loaded = Math.round([...sizes.values()].reduce((a,b) => a+b, 0) / 1e6);
      if (loaded) self.postMessage({progress: loaded});
    }
  });
}

self.onmessage = async ({data}) => {
  try {
    model ||= loadModel();
    const transcriber = await model;
    if (!data.audio) return self.postMessage({ready: true});
    const energy = data.audio.reduce((sum, sample) => sum + sample * sample, 0);
    if (!data.audio.length || energy / data.audio.length < 1e-7) return self.postMessage({text: ""});
    const result = await transcriber(data.audio, {
      language: data.language, task: "transcribe", chunk_length_s: 25, stride_length_s: 3
    });
    const text = result.text.replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]/g, "").trim();
    self.postMessage({text});
  } catch (err) {
    model = null;
    self.postMessage({error: err.message || "Model unavailable"});
  }
};
