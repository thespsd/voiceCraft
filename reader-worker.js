// Optional American English speech synthesis. Only the selected voice is fetched.
let model;
async function loadReader() {
  const { KokoroTTS } = await import("https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm");
  let last = -1;
  return KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
    dtype: "q8", device: "wasm",
    progress_callback(event) {
      if (event.status !== "progress") return;
      const progress = Math.round(event.loaded / 1e6);
      if (progress > last) self.postMessage({progress: last = progress});
    }
  });
}
self.onmessage = async ({data}) => {
  try {
    model ||= loadReader();
    const reader = await model;
    const result = await reader.generate(data.text, {voice: data.voice, speed:data.speed});
    const samples = result.audio;
    // Match the preview level while leaving headroom for louder consonants.
    let peak = 0, energy = 0;
    for (const sample of samples) {
      peak = Math.max(peak, Math.abs(sample));
      energy += sample * sample;
    }
    if (!Number.isFinite(peak) || !peak) throw new Error("No speech generated");
    const gain = Math.min(.9 / peak, .09 / Math.sqrt(energy / samples.length));
    for (let i = 0; i < samples.length; i++) samples[i] *= gain;
    self.postMessage({samples, rate:result.sampling_rate}, [samples.buffer]);
  } catch (error) {
    model = null;
    self.postMessage({error: String(error.message || error)});
  }
};
