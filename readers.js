// American English readers share one model. Device voices remain available independently.
function createReaders({$, locale, key, devices, deviceVoice, deviceName, gender, previewText, pausePlayback}) {
  const women = ["Heart","Bella","Nicole","Sarah","Nova","Sky","Alloy","Aoede","Jessica","Kore","River"];
  const men = ["Michael","Echo","Liam","Adam","Eric","Fenrir","Onyx","Puck","Santa"];
  const catalog = [women,men].flatMap((names,i) => names.map(name => ({
    id: (i ? "am_" : "af_") + name.toLowerCase(), name, group:i ? "men" : "women"
  })));
  const picker = $("voicePicker");
  const select = $("voiceSelect");
  const style = $("readerStyle");
  const isUS = locale === "en-US";
  const styleKey = key + ":style";
  const supported = !!(window.Worker && window.WebAssembly && window.AudioContext && window.caches);
  const savedReader = () => isUS && catalog.find(v => "kokoro:" + v.id === localStorage.getItem(key));
  const delivery = mode => ({
    speed: mode === "gentle" ? .92 : 1,
    volume: mode === "gentle" ? .78 : mode === "soft" ? .85 : 1
  });
  let source, filter, entries, sample, context, currentAudio, worker, pending;
  let version = 0, noticeTimer, preparing = false;
  const cache = new Map();
  const warmed = new Set();

  function notice(message, temporary = false) {
    const el = $("readerNotice");
    clearTimeout(noticeTimer);
    const host = document.querySelector("dialog[open]") || document.body;
    if (el.parentElement !== host) host.append(el);
    el.textContent = message;
    el.classList.toggle("hidden", !message);
    if (temporary) noticeTimer = setTimeout(() => notice(""), 5000);
  }

  function stop() {
    version++;
    if (sample) sample.pause();
    sample = null;
    if (currentAudio) currentAudio.stop();
    currentAudio = null;
    window.speechSynthesis?.cancel();
    $("previewVoiceBtn").textContent = "▶ Preview";
    notice("");
  }

  function unlock() {
    context ||= new AudioContext();
    return context.state === "running" ? Promise.resolve() : context.resume();
  }

  function resetWorker() {
    worker?.terminate();
    worker = null;
    warmed.clear();
    pending?.reject(new Error("Cancelled"));
  }

  function renderAudio(voice, text, speed, progress) {
    const cacheKey = JSON.stringify([voice, text, speed]);
    if (cache.has(cacheKey)) return Promise.resolve(cache.get(cacheKey));
    if (pending) {
      if (pending.key === cacheKey) return pending.promise;
      return pending.promise.catch(() => {}).then(() => {
        if (!progress()) throw new Error("Cancelled");
        return renderAudio(voice, text, speed, progress);
      });
    }
    worker ||= new Worker("reader-worker.js?v=2", {type:"module"});
    const task = {key: cacheKey};
    pending = task;
    task.promise = new Promise((resolve,reject) => {
      const timer = setTimeout(resetWorker, 180000);
      task.reject = reject;
      task.timer = timer;
      worker.onerror = () => reject(new Error("Reader unavailable"));
      worker.onmessage = ({data}) => {
        if ("progress" in data) return progress(data.progress);
        if (data.error || !data.samples?.length) return reject(new Error("No audio"));
        const buffer = context.createBuffer(1,data.samples.length,data.rate);
        buffer.copyToChannel(data.samples,0);
        if (cache.size >= 8) cache.delete(cache.keys().next().value);
        cache.set(cacheKey, buffer);
        warmed.add(voice);
        resolve(buffer);
      };
      worker.postMessage({voice,text,speed});
    }).finally(() => {
      clearTimeout(task.timer);
      pending = null;
    });
    return task.promise;
  }

  function deviceSpeak(text, rate, voice, mode, done) {
    if (!window.speechSynthesis) {
      notice("No device voice available. Choose another reader.", true);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    const settings = delivery(mode);
    utterance.lang = locale;
    utterance.rate = rate * settings.speed;
    utterance.volume = settings.volume;
    if (voice) utterance.voice = voice;
    utterance.onend = done;
    utterance.onerror = e => {
      if (!["canceled","interrupted"].includes(e.error)) notice("Couldn’t play this device voice.",true);
      done?.();
    };
    window.speechSynthesis.speak(utterance);
  }

  async function speak(text, rate = 1, done) {
    stop();
    const token = version;
    const voice = savedReader();
    const mode = localStorage.getItem(styleKey) || "normal";
    const finish = () => { if (version === token) done?.(); };
    if (!voice || !supported) return deviceSpeak(text,rate,deviceVoice(),mode,finish);
    const settings = delivery(mode);
    try {
      await unlock();
      const chunks = [];
      // Keep each generation well under the model's phoneme limit.
      for (const word of text.trim().split(/\s+/)) {
        const last = chunks.length-1;
        if (last < 0 || chunks[last].length + word.length > 185) chunks.push(word);
        else chunks[last] += " " + word;
      }
      for (const part of chunks) {
        if (token !== version) return;
        const status = mb => {
          if (version !== token) return false;
          notice(mb ? "Loading reader · " + mb + " MB" : "Preparing " + voice.name + "…");
          return true;
        };
        status();
        const buffer = await renderAudio(voice.id, part, Math.max(.5, rate * settings.speed), status);
        if (version !== token) return;
        notice("");
        const node = context.createBufferSource();
        const gain = context.createGain();
        gain.gain.value = settings.volume;
        node.buffer = buffer;
        node.connect(gain).connect(context.destination);
        await new Promise(resolve => {
          node.onended = resolve;
          node.start();
          currentAudio = node;
        });
        if (currentAudio === node) currentAudio = null;
      }
      finish();
    } catch {
      if (token !== version) return;
      notice("American reader unavailable. Trying the device voice.", true);
      deviceSpeak(text,rate,deviceVoice(),mode,finish);
    }
  }

  function describe() {
    const current = savedReader()?.name || deviceName(deviceVoice()) || "Automatic device voice";
    $("currentVoiceName").textContent = current;
    $("voiceSetupBtn").title = "Reading voice · " + current;
  }

  function showChoices(preferred) {
    const american = source === "us";
    const list = american ? catalog : devices().map((voice, i) => ({
      id:String(i), name:deviceName(voice), group:gender(voice), voice
    }));
    entries = list.filter(item => filter === "all" || item.group === filter);
    for (const button of document.querySelectorAll(".voice-filter")) {
      const group = button.dataset.voiceFilter;
      const count = list.filter(item => group === "all" || item.group === group).length;
      button.textContent = group[0].toUpperCase() + group.slice(1) + " · " + count;
      button.setAttribute("aria-pressed",group === filter);
      button.classList.toggle("active",group === filter);
      button.disabled = preparing || !count;
    }
    $("readerSource").hidden = !isUS;
    $("usReaders").setAttribute("aria-pressed",american);
    $("deviceReaders").setAttribute("aria-pressed",!american);
    select.replaceChildren();
    for (const group of ["women","men","other"]) {
      const options = entries.filter(item => item.group === group);
      if (!options.length) continue;
      const section = document.createElement("optgroup");
      section.label = group === "other" ? "More voices" : group === "women" ? "Women" : "Men";
      for (const entry of options) section.append(new Option(entry.name,entry.id));
      select.append(section);
    }
    const chosen = entries.find(item => item.id === preferred) ||
      entries.find(item => american ? item.id === savedReader()?.id : item.voice?.name === deviceVoice()?.name);
    if (chosen) select.value = chosen.id;
    if (!entries.length) select.append(new Option("No voices in this group",""));
    $("readerStatus").textContent = "";
    $("readerHelp").textContent = american ?
      "Preview all 20 US voices free. First use downloads Kokoro (92 MB plus runtime files) from Hugging Face and jsDelivr. Speech is generated on this device." :
      entries.length ? "These voices come from your device. Some use an online service." :
      "Try All or add a reading voice in your device settings.";
    if (american && !supported) $("readerHelp").textContent = "You can preview the voices here. Full playback needs a browser with WebAssembly, Web Audio and cache storage.";
    updateButtons();
  }

  function updateButtons() {
    const american = source === "us";
    for (const id of ["usReaders","deviceReaders","readerStyle"]) $(id).disabled = preparing;
    for (const id of ["voiceSelect","prevVoiceBtn","nextVoiceBtn","previewVoiceBtn","useReader"]) {
      $(id).disabled = preparing || !entries.length;
    }
    if (american && !supported) $("useReader").disabled = true;
    $("useReader").textContent = preparing ? "Preparing voice…" :
      american && !warmed.has(select.value) ? "Load & use voice" : "Use voice";
  }

  function preview() {
    stop();
    const token = version;
    const entry = entries.find(item => item.id === select.value);
    if (!entry) return;
    const done = () => {
      if (version !== token) return;
      sample = null;
      $("previewVoiceBtn").textContent = "▶ Preview";
    };
    $("readerStatus").textContent = "";
    $("previewVoiceBtn").textContent = "■ Stop";
    if (source === "device") return deviceSpeak(previewText(),1,entry.voice,style.value,done);
    const settings = delivery(style.value);
    sample = new Audio("previews/" + entry.id + ".wav");
    sample.volume = settings.volume;
    sample.playbackRate = settings.speed / .92;
    sample.onended = done;
    sample.play().catch(() => {
      if (version !== token) return;
      done();
      $("readerStatus").textContent = "Couldn’t play the sample. Check your connection.";
    });
  }

  function switchSource(next) {
    stop();
    source = next;
    filter = "all";
    style.value = localStorage.getItem(styleKey) || (source === "us" ? "gentle" : "normal");
    showChoices();
  }

  $("voiceSetupBtn").onclick = () => {
    pausePlayback();
    describe();
    switchSource(isUS && (savedReader() || !localStorage.getItem(key)) ? "us" : "device");
    picker.showModal();
  };
  $("usReaders").onclick = () => switchSource("us");
  $("deviceReaders").onclick = () => switchSource("device");
  $("closeVoicePickerBtn").onclick = () => picker.close();
  picker.onclose = () => {
    stop();
    if (preparing) resetWorker();
    preparing = false;
  };
  for (const button of document.querySelectorAll(".voice-filter")) {
    button.onclick = () => {
      if (preparing) return;
      stop();
      filter = button.dataset.voiceFilter;
      showChoices(select.value);
    };
  }
  function cycle(step) {
    select.selectedIndex = (select.selectedIndex + step + entries.length) % entries.length;
    updateButtons();
    preview();
  }
  $("nextVoiceBtn").onclick = () => cycle(1);
  $("prevVoiceBtn").onclick = () => cycle(-1);
  $("previewVoiceBtn").onclick = () => $("previewVoiceBtn").textContent.includes("Stop") ? stop() : preview();
  select.onchange = () => { updateButtons(); preview(); };
  style.onchange = preview;

  $("useReader").onclick = async () => {
    const entry = entries.find(item => item.id === select.value);
    if (!entry || preparing) return;
    stop();
    const token = version;
    if (source === "us" && !warmed.has(entry.id)) {
      preparing = true;
      updateButtons();
      const progress = mb => {
        if (version !== token) return false;
        $("readerStatus").textContent = mb ? "Loading model · " + mb + " MB" : "Loading " + entry.name + "…";
        return true;
      };
      progress();
      try {
        await unlock();
        if (version !== token) return;
        await renderAudio(entry.id, "Welcome.", .92, progress);
      } catch {
        if (version === token) $("readerStatus").textContent = "Couldn’t load this voice. Check your connection or try a device reader.";
        return;
      } finally {
        preparing = false;
        if (version !== token) $("readerStatus").textContent = "";
        updateButtons();
      }
    }
    if (version !== token || !picker.open) return;
    localStorage.setItem(key,source === "us" ? "kokoro:" + entry.id : entry.voice.name);
    localStorage.setItem(styleKey, style.value);
    describe();
    picker.close();
  };

  window.speechSynthesis?.addEventListener("voiceschanged", () => {
    describe();
    if (picker.open && source === "device") showChoices(select.value);
  });
  describe();
  return { stop, speak, hasReader: () => !!(supported && savedReader()) };
}
