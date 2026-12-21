(() => {
  const locale = localStorage.getItem("voicecraft_locale") || "en-US";
  const language = new Intl.Locale(locale).language;
  const suffix = locale === "en-US" ? "" : ":" + locale;
  const names = new Intl.DisplayNames(["en"], { type: "language" });
  const languageName = names.of(locale);
  const starters = window.VOICECRAFT_STARTERS;
  const segmenter = Intl.Segmenter && new Intl.Segmenter(locale, {granularity: "word"});

  function segments(text) {
    if (segmenter) return Array.from(segmenter.segment(text));
    return Array.from(text.matchAll(/[\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+/gu),
      ([segment]) => ({segment, isWordLike: /[\p{L}\p{N}]/u.test(segment)}));
  }

  function curriculum() {
    if (locale === "en-US") return window.VOICECRAFT_DATA;
    const phrases = starters[language] || [];
    const goals = ["Greeting", "Meeting someone", "Asking someone to repeat", "Finding your way", "Ordering a drink", "Saying thanks"];
    const categories = [];
    for (const [index, title] of ["First conversations", "Out and about"].entries()) {
      const start = index * 3;
      const lessons = phrases.slice(start, start + 3).map((phrase, i) => ({
        id: "intro-" + (start + i), phrase, focus: goals[start + i],
        tip: (language === "en" ? "" : starters.en[start + i] + " · ") +
          "Listen once, then repeat the phrase at the same pace.",
        syllables: normalizeWords(phrase)
      }));
      if (lessons.length) categories.push({
        title, badge: "Starter", subtitle: lessons[0].phrase, lessons
      });
    }
    if (state.customLessons.length) {
      categories.push({
        title: "My phrases", badge: "Personal", subtitle: "Practice your saved words and sentences",
        lessons: state.customLessons.map(item => ({
          ...item, focus: "Personal practice", syllables: normalizeWords(item.phrase),
          tip: item.tip || "Repeat slowly, then say the whole phrase naturally."
        }))
      });
    }
    return {
      categories,
      shadowingPassages: categories.map(cat => ({
        title: cat.title, level: languageName,
        text: cat.lessons.slice(0, 3).map(item => item.phrase).join(" ")
      })),
      freeSpeakPrompts: ["Introduce yourself to a new neighbor.", "Describe a meal you enjoyed recently.", "Ask for directions to a train station."]
    };
  }

  const STORAGE_KEY = "voicecraft_state_v1" + suffix;
  const AI_CONFIG_STORAGE = "voicecraft_ai_config";
  const THEME_STORAGE = "voicecraft_theme";
  const VOICE_STORAGE = "voicecraft_voice" + suffix;
  const VOICE_FILTER_STORAGE = "voicecraft_voice_filter";
  let DATA;
  const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  // --- Persistent State ---
  const todayStr = (offset = 0) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.lastPracticeDate !== todayStr()) {
          parsed.dailyCount = 0;
        }
        return {
          micLang: locale,
          streak: 0,
          lastPracticeDate: null,
          dailyCount: 0,
          scores: {},
          history: [],
          customLessons: [],
          ...parsed,
          dailyCount: parsed.lastPracticeDate === todayStr() ? (parsed.dailyCount || 0) : 0
        };
      }
    } catch (_) {}
    return {
      micLang: locale,
      streak: 0,
      lastPracticeDate: null,
      dailyCount: 0,
      scores: {},
      history: [],
      customLessons: []
    };
  }

  let state = loadState();
  if (state.lastPracticeDate && state.lastPracticeDate < todayStr(-1)) state.streak = 0;
  DATA = curriculum();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  // --- Active Session State ---
  let activeCategory = null;
  let activeLessons = [];
  let activeLessonIndex = 0;
  let activePassageIndex = 0;
  let activePromptIndex = 0;

  let mediaRecorder = null;
  let mediaStream = null;
  let audioChunks = [];
  let audioCtx = null;
  let analyser = null;
  let rafId = null;
  let recognition = null;
  let recStartTime = 0;
  let isRecording = false;
  let activeMode = null; // 'coach' | 'shadow' | 'free'
  let latestTranscript = "";
  let userAudioUrls = { coach: null, shadow: null, free: null };
  let userAudioBlobs = { coach: null, shadow: null, free: null };
  let correctionMode = false;
  let correctionWord = "";
  let missedWords = [];
  let repeatLoopTimer = null;
  let passageRepeatTimer = null;

  // --- DOM Helpers ---
  const $ = (id) => document.getElementById(id);

  const knownLocales = "en-US en-GB en-AU en-CA en-IN es-ES es-MX fr-FR fr-CA de-DE it-IT pt-BR pt-PT hi-IN te-IN ta-IN kn-IN ml-IN mr-IN bn-IN gu-IN ur-PK ar-SA ja-JP ko-KR zh-CN ru-RU nl-NL tr-TR id-ID vi-VN pl-PL".split(" ");
  function languageOptions() {
    const options = new Set([...knownLocales, locale]);
    for (const voice of window.speechSynthesis?.getVoices() || []) {
      try { options.add(new Intl.Locale(voice.lang.replaceAll("_", "-")).baseName); } catch {}
    }
    const sorted = Array.from(options).sort((a,b) => names.of(a).localeCompare(names.of(b)));
    $("languageSelect").replaceChildren(...sorted.map(code => new Option(names.of(code), code)), new Option("Other language code…", ""));
    $("languageSelect").value = locale;
  }

  function draftLocale() {
    try {
      const tag = new Intl.Locale($("languageSelect").value || $("languageCode").value.trim());
      return tag.language && tag.language !== "und" ? tag.baseName : "";
    } catch { return ""; }
  }

  function describeVoice(code) {
    const voices = languageVoices(code);
    const exact = voices.some(v => v.lang.replaceAll("_","-").toLowerCase() === code.toLowerCase());
    $("voiceInfo").textContent = exact ? "Reading voice available on this device." :
      voices.length ? "A reading voice is available in another regional accent." :
      "No matching voice detected. Add a reading voice in your device’s speech settings for playback.";
  }

  const packOptions = code => ({langs: [code], processLocally: true});
  let packVersion = 0;
  const whisperLanguages = new Set(("en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su").split(" "));
  let speechWorker;
  let speechBusy = false;
  let whisperReady = false;
  const useWhisper = () => localStorage.getItem("voicecraft_local:" + locale) === "whisper";

  function runWhisper(audio) {
    if (speechBusy) return Promise.reject(new Error("Speech model busy"));
    return new Promise((resolve, reject) => {
      speechWorker ||= new Worker("speech-worker.js?v=1", {type: "module"});
      speechBusy = true;
      const finish = (error, result) => {
        clearTimeout(timer);
        speechBusy = false;
        if (error) {
          speechWorker.terminate();
          speechWorker = null;
          whisperReady = false;
          reject(new Error(error));
        } else {
          whisperReady = true;
          resolve(result);
        }
      };
      const timer = setTimeout(() => finish("Model timed out"), 180000);
      speechWorker.onerror = () => finish("Model failed to load");
      speechWorker.onmessage = ({data}) => {
        if (data.progress) {
          $("whisperInfo").textContent = "Loading model · " + data.progress + " MB";
          return;
        }
        finish(data.error, data.text);
      };
      speechWorker.postMessage({audio, language}, audio ? [audio.buffer] : []);
    });
  }

  async function transcribeRecording(blob) {
    const decoder = new OfflineAudioContext(1, 1, 16000);
    const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
    return runWhisper(decoded.getChannelData(0).slice());
  }

  function showWhisper(code) {
    const supported = code && whisperLanguages.has(new Intl.Locale(code).language) &&
      window.Worker && window.OfflineAudioContext && window.WebAssembly && window.caches;
    $("whisperPanel").classList.toggle("hidden", !supported);
    const selected = localStorage.getItem("voicecraft_local:" + code) === "whisper";
    $("useWhisper").checked = selected;
    $("whisperOption").classList.toggle("hidden", !whisperReady && !selected);
    $("downloadWhisper").classList.toggle("hidden", whisperReady || selected);
    $("whisperInfo").textContent = whisperReady || selected
      ? "Runs on your device. Model files may download again if the browser clears its cache."
      : "About 41 MB of weights plus runtime files from Hugging Face and jsDelivr. Saved in browser cache. Works across languages.";
  }

  $("downloadWhisper").onclick = async () => {
    $("downloadWhisper").disabled = true;
    $("useLanguage").disabled = true;
    $("languageSelect").disabled = $("languageCode").disabled = true;
    $("whisperInfo").textContent = "Loading multilingual model…";
    try {
      await runWhisper();
      showWhisper(draftLocale());
      $("useWhisper").checked = true;
      $("localSpeech").checked = false;
    } catch {
      $("whisperInfo").textContent = "Download failed. Check your connection and available storage, then retry.";
    } finally {
      $("downloadWhisper").disabled = $("useLanguage").disabled = false;
      $("languageSelect").disabled = $("languageCode").disabled = false;
    }
  };
  $("useWhisper").onchange = () => {
    if ($("useWhisper").checked) $("localSpeech").checked = false;
  };
  $("localSpeech").onchange = () => {
    if ($("localSpeech").checked) $("useWhisper").checked = false;
  };

  async function inspectPack(installed = false) {
    const version = ++packVersion;
    const code = draftLocale();
    $("languageCode").classList.toggle("hidden", !!$("languageSelect").value);
    showWhisper(code);
    $("useLanguage").disabled = !code || speechBusy;
    $("downloadPack").classList.add("hidden");
    $("downloadPack").disabled = false;
    $("localOption").classList.add("hidden");
    $("localSpeech").checked = false;
    $("packInfo").textContent = "";
    $("voiceInfo").textContent = "";
    const info = $("lessonInfo");
    if (!code) {
      info.textContent = "Enter a valid language tag, such as sw-KE.";
      return;
    }
    describeVoice(code);
    info.textContent = code === "en-US" ? "Full American English pronunciation course." :
      starters[new Intl.Locale(code).language] ? "Includes six starter phrases. Create more with AI or My List." :
      names.of(code) + " · Add phrases in My List or generate a lesson with AI.";
    const status = $("packInfo");
    if (!SpeechRecognitionAPI?.available || !SpeechRecognitionAPI?.install) {
      status.textContent = SpeechRecognitionAPI ? "This browser doesn’t offer model downloads. Try browser recognition or rate yourself." :
        "Recognition is unavailable here. Record, play back and rate yourself.";
      return;
    }
    status.textContent = "Checking speech model…";
    try {
      const result = await SpeechRecognitionAPI.available(packOptions(code));
      if (version !== packVersion) return;
      if (result === "available") {
        status.textContent = "Speech model installed.";
        $("localOption").classList.remove("hidden");
        if (installed) $("useWhisper").checked = false;
        $("localSpeech").checked = !$("useWhisper").checked && (installed || localStorage.getItem("voicecraft_local:" + code) !== "off");
      } else if (result === "downloadable") {
        status.textContent = "Available to download for local transcription.";
        $("downloadPack").classList.remove("hidden");
      } else if (result === "downloading") {
        status.textContent = "Downloading…";
        setTimeout(() => {
          if (version === packVersion && $("languageDialog").open) inspectPack(true);
        }, 2500);
      } else {
        status.textContent = "No local model for this language here. Try browser recognition or self-rating.";
      }
    } catch {
      if (version === packVersion) status.textContent = "Couldn’t check local models. You can still practice.";
    }
  }

  $("languageName").textContent = languageName;
  $("languageBtn").addEventListener("click", () => {
    if (isRecording || speechBusy) return alert("Finish recording or loading the speech model before changing languages.");
    languageOptions();
    $("languageCode").value = "";
    $("languageDialog").showModal();
    inspectPack();
  });
  $("closeLanguage").onclick = () => $("languageDialog").close();
  $("languageDialog").onclose = () => ++packVersion;
  $("languageSelect").onchange = $("languageCode").oninput = () => inspectPack();
  $("downloadPack").onclick = async () => {
    const version = packVersion;
    $("downloadPack").disabled = true;
    $("packInfo").textContent = "Downloading speech model…";
    try {
      const ok = await SpeechRecognitionAPI.install(packOptions(draftLocale()));
      if (!ok) throw new Error();
      if (version === packVersion) await inspectPack(true);
    } catch {
      if (version !== packVersion) return;
      $("packInfo").textContent = "Installation didn’t finish. Retry or continue without a download.";
      $("downloadPack").disabled = false;
    }
  };
  $("useLanguage").onclick = () => {
    const code = draftLocale();
    if (!code) return;
    localStorage.setItem("voicecraft_local:" + code, $("useWhisper").checked ? "whisper" : $("localSpeech").checked ? "on" : "off");
    $("languageDialog").close();
    if (code === locale) return;
    localStorage.setItem("voicecraft_locale", code);
    window.speechSynthesis?.cancel();
    window.location.reload();
  };

  function createRecognition() {
    const engine = new SpeechRecognitionAPI();
    engine.lang = locale;
    if (localStorage.getItem("voicecraft_local:" + locale) === "on") engine.processLocally = true;
    return engine;
  }

  function languageVoices(code = locale) {
    const voices = window.speechSynthesis?.getVoices() || [];
    const exact = voices.filter(v => v.lang.replaceAll("_","-").toLowerCase() === code.toLowerCase());
    return exact.length ? exact : voices.filter(v => v.lang.split(/[-_]/)[0].toLowerCase() === code.split("-")[0]);
  }
  function friendlyVoiceName(voice) {
    return voice.name
      .replace(/Microsoft|Google|Apple|Natural|Online|Desktop/g, "")
      .replace(/\s+/g, " ")
      .trim() || languageName;
  }

  function getVoiceGender(voice) {
    const name = `${voice.name || ""} ${voice.voiceURI || ""}`.toLowerCase();
    if (/female|woman|samantha|victoria|ava|allison|susan|zira|jenny|aria|sara|ana|hazel|michelle|karen|serena|tessa|moira|fiona|veena|raveena|julia|emma|olivia|amy|alice|natalie|claire|linda/.test(name)) {
      return "women";
    }
    if (/male|man|daniel|david|mark|james|alex|tom|ryan|fred|george|richard|aaron|guy|jack|christopher|noah/.test(name)) {
      return "men";
    }
    return "other";
  }

  function getSelectedVoice() {
    const voices = languageVoices();
    const savedName = localStorage.getItem(VOICE_STORAGE);
    return voices.find((voice) => voice.name === savedName) ||
      voices.find((voice) => /Samantha|Jenny|Aria|Ava|Natural|Google US/i.test(voice.name)) ||
      voices[0] ||
      null;
  }

  function populateVoicePicker() {
    const voices = languageVoices();
    const select = $("voiceSelect");
    const selected = getSelectedVoice();
    const filter = localStorage.getItem(VOICE_FILTER_STORAGE) || "all";

    document.querySelectorAll(".voice-filter").forEach((button) => {
      button.classList.toggle("active", button.dataset.voiceFilter === filter);
    });

    const filtered = filter === "all"
      ? [...voices].sort((a, b) =>
          Number(getVoiceGender(b) === "women") - Number(getVoiceGender(a) === "women")
        )
      : voices.filter((voice) => getVoiceGender(voice) === filter);

    const women = filtered.filter((voice) => getVoiceGender(voice) === "women");
    const men = filtered.filter((voice) => getVoiceGender(voice) === "men");
    const other = filtered.filter((voice) => getVoiceGender(voice) === "other");

    const optionGroup = (label, group) => group.length
      ? `<optgroup label="${label}">${group.map((voice) =>
          `<option value="${escapeHtml(voice.name)}">${escapeHtml(friendlyVoiceName(voice))}</option>`
        ).join("")}</optgroup>`
      : "";

    select.innerHTML =
      optionGroup("Women voices", women) +
      optionGroup("Men voices", men) +
      optionGroup("Other voices", other);

    if (selected) {
      select.value = selected.name;
      $("currentVoiceName").textContent = friendlyVoiceName(selected);
    } else {
      $("currentVoiceName").textContent = "No matching voice detected";
    }
  }

  function openVoicePicker() {
    populateVoicePicker();
    $("voicePicker").classList.remove("hidden");
  }

  function cycleNextVoice() {
    const filter = localStorage.getItem(VOICE_FILTER_STORAGE) || "all";
    const available = languageVoices();
    const voices = filter === "all"
      ? available
      : available.filter((voice) => getVoiceGender(voice) === filter);
    if (!voices.length) {
      populateVoicePicker();
      return;
    }
    const selected = getSelectedVoice();
    const currentIndex = voices.findIndex((voice) => voice.name === selected?.name);
    const next = voices[(currentIndex + 1) % voices.length];
    localStorage.setItem(VOICE_STORAGE, next.name);
    populateVoicePicker();
    speakText(DATA.categories[0]?.lessons[0]?.phrase || languageName, 0.92);
  }

  $("closeVoicePickerBtn").addEventListener("click", () => {
    $("voicePicker").classList.add("hidden");
  });
  $("voiceSetupBtn").addEventListener("click", openVoicePicker);

  $("nextVoiceBtn").addEventListener("click", cycleNextVoice);

  document.querySelectorAll(".voice-filter").forEach((button) => {
    button.addEventListener("click", () => {
      const filter = button.dataset.voiceFilter;
      localStorage.setItem(VOICE_FILTER_STORAGE, filter);
      populateVoicePicker();
      const selected = getSelectedVoice();
      if (selected) speakText(DATA.categories[0]?.lessons[0]?.phrase || languageName, 0.92);
    });
  });

  $("voiceSelect").addEventListener("change", () => {
    localStorage.setItem(VOICE_STORAGE, $("voiceSelect").value);
    populateVoicePicker();
    speakText(DATA.categories[0]?.lessons[0]?.phrase || languageName, 0.92);
  });

  if ("speechSynthesis" in window) {
    window.speechSynthesis.onvoiceschanged = () => {
      populateVoicePicker();
      if ($("languageDialog").open && draftLocale()) describeVoice(draftLocale());
    };
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const isDark = theme === "dark";
    $("themeIcon").innerHTML = isDark
      ? '<use href="#icon-moon"/>'
      : '<use href="#icon-sun"/>';
    $("themeToggleBtn").setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
  }

  const savedTheme = localStorage.getItem(THEME_STORAGE);
  const initialTheme = savedTheme || (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  applyTheme(initialTheme);

  $("themeToggleBtn").addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_STORAGE, nextTheme);
    applyTheme(nextTheme);
  });

  // --- AI Provider Management ---
  const AI_DEFAULTS = {
    gemini: {
      endpoint: "https://generativelanguage.googleapis.com",
      help: "Audio + text · Gemini receives recordings for pronunciation feedback.",
      links: [["Get Gemini API key", "https://aistudio.google.com/app/apikey"]]
    },
    openai: {
      endpoint: "https://api.openai.com/v1",
      help: "Text coaching · GPT-6 uses the Responses API. Other models use Chat Completions.",
      links: [
        ["Get OpenAI API key", "https://platform.openai.com/api-keys"],
        ["OpenAI API reference", "https://platform.openai.com/docs/api-reference"]
      ]
    },
    openrouter: {
      endpoint: "https://openrouter.ai/api/v1",
      help: "Text coaching · Free picks a free model. Auto may use paid models. Your prompts go through OpenRouter to its selected provider.",
      links: [["Get OpenRouter API key", "https://openrouter.ai/keys"]]
    },
    ollama: {
      endpoint: "http://localhost:11434",
      help: "Local text coaching · Choose an installed model and allow this site in Ollama.",
      links: [["Get Ollama", "https://ollama.com/download"], ["Ollama models", "https://ollama.com/library"]]
    }
  };

  function getAIConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(AI_CONFIG_STORAGE) || "{}");
      return { provider: "gemini", endpoint: "", model: "", key: "", ...saved };
    } catch (_) {
      return { provider: "gemini", endpoint: "", model: "", key: "" };
    }
  }

  function isAIConfigured(config = getAIConfig()) {
    if (config.provider === "ollama") return Boolean(config.endpoint && config.model);
    return Boolean(AI_DEFAULTS[config.provider] && config.key && config.model && config.endpoint);
  }

  const AI_MODELS = {
    gemini: [
      ["gemini-3.8-flash", "Gemini 3.8 Flash"],
      ["gemini-3.6-flash", "Gemini 3.6 Flash"],
      ["gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite"],
      ["gemini-3.1-flash-lite", "Gemini 3.1 Flash Lite"]
    ],
    openai: [
      ["gpt-6-luna", "GPT-6 Luna"],
      ["gpt-6.2-sol", "GPT-6.2 Sol"],
      ["gpt-6.3-astra", "GPT-6.3 Astra"],
      ["gpt-4.1-mini", "GPT-4.1 mini"],
      ["gpt-4o-mini", "GPT-4o mini"]
    ],
    openrouter: [
      ["openrouter/free", "Free · automatic selection"],
      ["openrouter/auto", "Auto · may use paid models"]
    ],
    ollama: [
      ["llama3.2", "Llama 3.2"],
      ["gemma3", "Gemma 3"],
      ["qwen3", "Qwen 3"],
      ["mistral", "Mistral"]
    ]
  };

  let verified = null;
  let testedDraft = null;
  let draftVersion = 0;
  const sameConfig = (a, b) => a && b && ["provider","model","endpoint","key"].every(k => a[k] === b[k]);

  function showConnection() {
    const saved = getAIConfig();
    const connected = Boolean(navigator.onLine && sameConfig(verified, saved));
    const label = !navigator.onLine ? "Offline" : connected ? "Connected" :
      isAIConfigured(saved) ? "Connection unverified" : "Disconnected";
    const button = $("aiSettingsBtn");
    button.classList.toggle("active", connected);
    button.title = "AI settings · " + label + (saved.model ? " · " + saved.model : "");
    button.setAttribute("aria-label", button.title);
  }

  function updateAiStatusUI() {
    showConnection();
    $("buildStatus").textContent = isAIConfigured() ? "Get three phrases with speaking tips." : "Tap AI to connect a model. Daily practice is free.";
  }

  window.addEventListener("offline", () => {
    verified = testedDraft = null;
    showConnection();
  });
  window.addEventListener("online", showConnection);
  window.addEventListener("storage", event => {
    if (event.key === AI_CONFIG_STORAGE || !event.key) {
      verified = testedDraft = null;
      updateAiStatusUI();
    }
  });

  function setupMessage(text, kind = "") {
    $("aiSetupStatus").textContent = text;
    $("aiSetupStatus").className = "ai-setup-status " + kind;
  }

  function resetDraft() {
    draftVersion++;
    testedDraft = null;
    setupMessage("");
    $("testAiBtn").disabled = false;
  }

  function updateAIProviderFields() {
    resetDraft();
    const provider = $("aiProviderSelect").value;
    const defaults = AI_DEFAULTS[provider];
    const saved = getAIConfig();
    const current = saved.provider === provider;
    const model = current && saved.model || AI_MODELS[provider][0][0];
    const choices = $("modelChoice");
    choices.replaceChildren(...AI_MODELS[provider].map(([id, name]) => new Option(name, id)),
      new Option("Custom model…", ""));
    choices.value = model;
    $("aiModelInput").value = choices.value ? "" : model;
    $("aiModelInput").classList.toggle("hidden", Boolean(choices.value));
    $("aiEndpointInput").value = current && saved.endpoint || defaults.endpoint;
    $("advancedAI").open = $("aiEndpointInput").value !== defaults.endpoint;
    $("aiKeyInput").value = current ? saved.key : "";
    $("aiProviderHelp").textContent = defaults.help;
    $("aiKeyLabel").classList.toggle("hidden", provider === "ollama");
    $("aiKeyInput").classList.toggle("hidden", provider === "ollama");
    $("aiKeyLinks").innerHTML = defaults.links.map(([label, url]) =>
      '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + ' ↗</a>'
    ).join("");
    if (current && isAIConfigured(saved)) {
      const connected = sameConfig(verified, saved) && navigator.onLine;
      setupMessage(connected ? "Connected · " + model : "Saved · Test or use the model to verify.", connected ? "success" : "");
    }
  }

  $("aiSettingsBtn").addEventListener("click", () => {
    const config = getAIConfig();
    $("aiProviderSelect").value = AI_DEFAULTS[config.provider] ? config.provider : "gemini";
    updateAIProviderFields();
    if (config.provider === "github") setupMessage("GitHub Models has retired. Choose a new provider.", "error");
    $("aiModal").classList.remove("hidden");
    $("aiProviderSelect").focus();
  });

  $("aiProviderSelect").addEventListener("change", updateAIProviderFields);
  $("modelChoice").addEventListener("change", () => {
    resetDraft();
    const custom = !$("modelChoice").value;
    $("aiModelInput").classList.toggle("hidden", !custom);
    if (custom) $("aiModelInput").focus();
  });
  for (const id of ["aiEndpointInput", "aiModelInput", "aiKeyInput"]) {
    $(id).addEventListener("input", resetDraft);
  }
  function closeAI() {
    resetDraft();
    $("aiKeyInput").value = "";
    $("aiModal").classList.add("hidden");
    $("aiSettingsBtn").focus();
  }
  $("closeAiModalBtn").addEventListener("click", closeAI);
  $("aiModal").addEventListener("click", event => {
    if (event.target === $("aiModal")) closeAI();
  });

  function readDraft() {
    const config = {
      provider: $("aiProviderSelect").value,
      endpoint: $("aiEndpointInput").value.trim().replace(/\/+$/, ""),
      model: $("modelChoice").value || $("aiModelInput").value.trim(),
      key: $("aiKeyInput").value.trim()
    };
    if (!config.endpoint || !config.model) {
      setupMessage("Enter an endpoint and model ID.", "error");
      return;
    }
    if (config.provider !== "ollama" && !config.key) {
      setupMessage("Enter an API key to use this provider.", "error");
      return;
    }
    return config;
  }

  $("saveAiKeyBtn").addEventListener("click", () => {
    const config = readDraft();
    if (!config) return;
    localStorage.setItem(AI_CONFIG_STORAGE, JSON.stringify(config));
    if (sameConfig(config, testedDraft)) verified = config;
    else if (!sameConfig(config, verified)) verified = null;
    updateAiStatusUI();
    closeAI();
  });

  $("clearAiKeyBtn").addEventListener("click", () => {
    localStorage.removeItem(AI_CONFIG_STORAGE);
    verified = null;
    updateAiStatusUI();
    closeAI();
  });

  $("testAiBtn").addEventListener("click", async () => {
    const config = readDraft();
    if (!config) return;
    const version = draftVersion;
    testedDraft = null;
    setupMessage("Checking " + config.model + "…");
    $("testAiBtn").disabled = true;
    try {
      await askAIText("Reply with just the word connected.", config);
      if (version !== draftVersion) return;
      testedDraft = config;
      setupMessage(sameConfig(config, getAIConfig()) ? "Connected" : "Connected · Save to use this model.", "success");
    } catch (error) {
      if (version === draftVersion) setupMessage("Couldn’t connect. Check the key, model and endpoint. " + error.message, "error");
    } finally {
      if (version === draftVersion) $("testAiBtn").disabled = false;
    }
  });

  async function askAIText(prompt, config = getAIConfig(), audio = null) {
    if (!isAIConfigured(config)) throw new Error("Choose a model in AI first.");
    let success = false;
    try {
      const {provider, endpoint, model, key} = config;
      const headers = { "Content-Type": "application/json" };
      let url, body, extract;
      if (provider === "gemini") {
        url = endpoint + "/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
        headers["x-goog-api-key"] = key;
        const parts = [{ text: prompt }];
        if (audio) parts.push({inlineData: audio});
        body = { contents: [{ parts }] };
        if (audio) body.generationConfig = {responseMimeType: "application/json"};
        extract = data => data.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text).join("");
      } else if (provider === "openai" && /^gpt-6/.test(model)) {
        url = endpoint + "/responses";
        headers.Authorization = "Bearer " + key;
        body = { model, input: prompt, store: false };
        extract = data => data.output?.flatMap(item => item.content || [])
          .filter(part => part.type === "output_text").map(part => part.text).join("");
      } else {
        const local = provider === "ollama";
        url = endpoint + (local ? "/api/chat" : "/chat/completions");
        body = { model, messages: [{role: "user", content: prompt}] };
        if (local) body.stream = false;
        else headers.Authorization = "Bearer " + key;
        extract = data => local ? data.message?.content : data.choices?.[0]?.message?.content;
      }
      const response = await fetch(url, {
        method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60000)
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const reply = extract(await response.json())?.trim();
      if (!reply) throw new Error("Empty model response.");
      success = true;
      return reply;
    } finally {
      if (sameConfig(config, getAIConfig())) {
        verified = success ? config : null;
        showConnection();
      }
    }
  }

  let playingAudio;
  function stopPlayback() {
    playingAudio?.pause();
    window.speechSynthesis?.cancel();
  }
  const studio = PracticeStudio.mount({
    $, current: () => state, date: todayStr, speak: speakText, language, locale,
    normalize: normalizeWords, save: saveState, play: playAudio,
    name: languageName, starters: starters[language], connected: isAIConfigured, ask: askAIText,
    canDictate: () => Boolean(SpeechRecognitionAPI && !useWhisper()), recognition: createRecognition,
    hasVoice: () => languageVoices().length > 0, pool: () => curriculum().categories.flatMap(cat => cat.lessons),
    lesson: () => activeLessons[activeLessonIndex],
    start: category => {
      document.querySelector('[data-tab="practice"]').click();
      openCategory(category);
    }
  });

  // --- Navigation ---
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      stopPlayback();
      studio.stopMirror();
      if (isRecording) stopActiveRecording();
      window.scrollTo(0, 0);
      document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".tab-view").forEach((v) => v.classList.remove("active"));
      $(`tab-${tab}`).classList.add("active");
      if (tab !== "practice") stopRepeatLoop();
      if (tab === "practice" && $("coachView").classList.contains("hidden")) renderCategories();
      if (tab === "fluency") {
        DATA = curriculum();
        renderShadowing();
      }
      if (tab === "progress") renderProgress();
      if (tab === "custom") renderCustomList();
    });
  });

  // --- Speech Synthesis (Selected practice language) ---
  function speakText(text, rate = 1.0) {
    playingAudio?.pause();
    if (!("speechSynthesis" in window)) {
      alert("Text-to-speech is not supported in this browser.");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = locale;
    utter.rate = rate;

    const selected = getSelectedVoice();
    if (selected) utter.voice = selected;

    window.speechSynthesis.speak(utter);
  }

  // --- Category List & Daily Goal ---
  const practiceText = $("practiceText");
  practiceText.lang = locale;
  practiceText.addEventListener("input", () => practiceText.setCustomValidity(""));
  $("quickPractice").addEventListener("submit", event => {
    event.preventDefault();
    const phrase = practiceText.value.trim();
    const words = normalizeWords(phrase);
    if (!words.length) {
      practiceText.setCustomValidity("Enter at least one word or number.");
      practiceText.reportValidity();
      return;
    }
    const saved = state.customLessons.find(item => item.phrase === phrase);
    const previous = state.review.find(item => item.id.startsWith("quick-") && item.phrase === phrase);
    practiceText.blur();
    openCategory({
      title: "Quick practice", badge: "Quick practice",
      lessons: [{
        id: saved?.id || previous?.id || "quick-" + Date.now(),
        phrase, focus: languageName, syllables: words.length > 1 ? words : [],
        tip: saved?.tip || (words.length === 1
          ? "Listen slowly, then repeat the word twice. Compare your first and latest recordings."
          : "Tap any word to hear it slowly. Then record the whole line and compare the rhythm.")
      }]
    });
  });

  $("scenario").addEventListener("submit", async event => {
    event.preventDefault();
    const topic = $("topic").value.trim();
    if (!topic || $("buildLesson").disabled) return;
    if (!isAIConfigured()) return $("aiSettingsBtn").click();
    $("buildLesson").disabled = true;
    $("practiceNow").disabled = true;
    $("buildStatus").textContent = "Writing three practice phrases…";
    try {
      const text = await askAIText(
        'Write three short, natural sentences in ' + languageName + ' (' + locale + ') for this situation: ' + JSON.stringify(topic) +
        '. Return only a JSON array of three objects with string fields phrase in the requested language, focus in English (sound or rhythm), tip (English meaning and specific mouth or stress instruction).'
      );
      const rows = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ""));
      if (!Array.isArray(rows) || rows.length !== 3 ||
          !rows.every(row => ["phrase","focus","tip"].every(key => typeof row?.[key] === "string" && row[key].trim()))) {
        throw new Error("Incomplete lesson");
      }
      const id = Date.now();
      const lessons = rows.map(({phrase, focus, tip}, index) => ({
        id: "scenario-" + id + "-" + index, phrase, focus, tip, ipa: "", syllables: normalizeWords(phrase)
      }));
      if (locale !== "en-US") {
        state.customLessons.unshift(...lessons.filter(row => !state.customLessons.some(item => item.phrase === row.phrase)));
        saveState();
      }
      $("buildStatus").textContent = locale === "en-US" ? "Lesson ready. Choose Create for a fresh set." : "Practice phrases saved in My List.";
      document.querySelector('[data-tab="practice"]').click();
      openCategory({badge: "AI lesson", title: topic, lessons});
    } catch {
      $("buildStatus").textContent = "Couldn’t create a lesson. Check the connection in AI and try again.";
    } finally {
      $("buildLesson").disabled = false;
      $("practiceNow").disabled = false;
    }
  });

  $("goalSelect").onchange = () => {
    state.goal = Number($("goalSelect").value);
    saveState();
    renderCategories();
  };

  function renderCategories() {
    studio.dashboard();
    if (state.lastPracticeDate && state.lastPracticeDate < todayStr(-1)) state.streak = 0;
    const goal = state.goal || 5;
    if (state.lastPracticeDate !== todayStr()) state.dailyCount = 0;
    DATA = curriculum();
    const pool = DATA.categories.flatMap(cat => cat.lessons);
    const recent = state.history.map(item => item.lessonId);
    // Revisit unfinished lessons first, rotating away from the most recent attempts.
    const priority = item => ((state.scores[item.id] || 0) >= 85 ? 100 : 0) +
      (recent.includes(item.id) ? recent.length - recent.indexOf(item.id) : 0);
    const remaining = goal - state.dailyCount;
    const size = remaining > 0 ? remaining : goal;
    const due = studio.due().slice(0, Math.ceil(size / 2)).map(item =>
      pool.find(row => row.id === item.id) || {...item, syllables:normalizeWords(item.phrase)});
    const scheduled = new Map(state.review.map(row => [row.id,row.due]));
    const rank = item => priority(item) + (scheduled.get(item.id) > todayStr() ? 200 : 0);
    const others = pool.filter(row => !due.some(item => item.phrase === row.phrase));
    const lessons = [...due, ...others.sort((a,b) => rank(a) - rank(b))].slice(0,size);
    $("dailyTitle").textContent = remaining <= 0 ? "Daily goal reached" : state.dailyCount ? "Keep going" : "Today’s practice";
    $("dailyFocus").textContent = lessons.length ? "Up next · " + lessons[0].focus :
      "Add a phrase in " + languageName + " or create an AI lesson below.";
    $("startDaily").textContent = (remaining <= 0 ? "Extra practice" : state.dailyCount ? "Continue practice" : "Start practice") + " →";
    if (!lessons.length) $("startDaily").textContent = "Add a phrase →";
    $("startDaily").onclick = () => !lessons.length ? document.querySelector('[data-tab="custom"]').click() : openCategory({title:"Daily practice", badge:"Daily practice", lessons});
    const masteredCount = Object.values(state.scores).filter((s) => s >= 85).length;
    $("totalMasteredLabel").textContent = `${masteredCount} mastered`;
    $("streakCount").textContent = state.streak;

    const capped = Math.min(state.dailyCount, goal);
    $("dailyGoalText").textContent = `${capped}/${goal}`;
    const circumference = 150.8;
    const offset = circumference - (capped / goal) * circumference;
    $("dailyRing").style.strokeDashoffset = offset;

    const container = $("categoryCards");
    container.innerHTML = "";
    DATA.categories.forEach((cat) => {
      const doneInCat = cat.lessons.filter((l) => (state.scores[l.id] || 0) >= 85).length;
      const card = document.createElement("button");
      card.className = "cat-card";
      card.style.setProperty("--done", (100 * doneInCat / cat.lessons.length) + "%");
      card.innerHTML = `
        <div class="cat-left">
          <span class="cat-badge">${cat.badge}</span>
          <span class="cat-title">${cat.title}</span>
          <span class="cat-sub">${cat.subtitle}</span>
        </div>
        <div class="cat-right">${doneInCat}/${cat.lessons.length} →</div>
      `;
      card.addEventListener("click", () => openCategory(cat));
      container.appendChild(card);
    });
  }

  function openCategory(cat) {
    activeCategory = cat;
    activeLessons = cat.lessons;
    activeLessonIndex = 0;
    if ($("coachView").classList.contains("hidden")) {
      window.history.pushState({ voicecraftView: "coach" }, "", window.location.href);
    }
    $("categoryListView").classList.add("hidden");
    $("coachView").classList.remove("hidden");
    renderLesson();
  }

  function openCustomInCoach(customItem) {
    activeCategory = { title: "My List", badge: "Custom" };
    activeLessons = [{
      id: customItem.id,
      phrase: customItem.phrase,
      ipa: "",
      focus: "Personal practice item",
      syllables: normalizeWords(customItem.phrase),
      tip: customItem.tip || "Speak clearly, pause naturally between words, and listen back to your recording."
    }];
    activeLessonIndex = 0;
    document.querySelector('[data-tab="practice"]').click();
    if ($("coachView").classList.contains("hidden")) {
      window.history.pushState({ voicecraftView: "coach" }, "", window.location.href);
    }
    $("categoryListView").classList.add("hidden");
    $("coachView").classList.remove("hidden");
    renderLesson();
  }

  function closeCoachView() {
    stopPlayback();
    studio.clearTakes();
    userAudioBlobs.coach = null;
    stopActiveRecording();
    $("coachView").classList.add("hidden");
    $("categoryListView").classList.remove("hidden");
    renderCategories();
  }

  function returnToPreviousScreen() {
    if ($("practiceDialog").open) return $("practiceDialog").close();
    if ($("languageDialog").open) return $("languageDialog").close();
    if (!$("voicePicker").classList.contains("hidden")) {
      $("voicePicker").classList.add("hidden");
      return;
    }
    if (!$("aiModal").classList.contains("hidden")) {
      closeAI();
      return;
    }
    if (!$("missedWordsPanel").classList.contains("hidden")) {
      closeCorrectionPractice();
      return;
    }
    if (!$("coachView").classList.contains("hidden")) {
      const wasCoachHistory = window.history.state && window.history.state.voicecraftView === "coach";
      closeCoachView();
      if (wasCoachHistory) {
        window.history.back();
      }
      return;
    }

    const activeTab = document.querySelector(".tab-view.active");
    if (activeTab && activeTab.id !== "tab-practice") {
      document.querySelector('[data-tab="practice"]').click();
      return;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  $("backToCategoriesBtn").addEventListener("click", returnToPreviousScreen);

  window.addEventListener("popstate", returnToPreviousScreen);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      returnToPreviousScreen();
    }
  });

  let swipeStartX = null;
  let swipeStartY = null;
  document.addEventListener("touchstart", (event) => {
    if (!event.changedTouches.length) return;
    swipeStartX = event.changedTouches[0].clientX;
    swipeStartY = event.changedTouches[0].clientY;
  }, { passive: true });

  document.addEventListener("touchend", (event) => {
    if (swipeStartX === null || !event.changedTouches.length) return;
    const dx = event.changedTouches[0].clientX - swipeStartX;
    const dy = event.changedTouches[0].clientY - swipeStartY;
    swipeStartX = null;
    swipeStartY = null;
    if (dx > 90 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      returnToPreviousScreen();
    }
  }, { passive: true });

  function renderLesson() {
    stopPlayback();
    window.scrollTo(0, 0);
    $("aiPhrasePanel").classList.add("hidden");
    const lesson = activeLessons[activeLessonIndex];
    userAudioBlobs.coach = null;
    studio.lessonUI(lesson, activeLessonIndex, activeLessons.length);
    $("lessonCounter").textContent = `${activeLessonIndex + 1} / ${activeLessons.length}`;
    $("coachBadge").textContent = activeCategory.badge || activeCategory.title;
    $("coachFocus").textContent = lesson.focus;
    const coachPhrase = $("coachPhrase");
    coachPhrase.innerHTML = "";
    coachPhrase.lang = locale;
    coachPhrase.dir = "auto";
    segments(lesson.phrase).forEach(({segment: part, isWordLike}) => {
      const word = part;
      if (!isWordLike) {
        coachPhrase.appendChild(document.createTextNode(part));
        return;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "phrase-word";
      button.textContent = word;
      button.title = `Play "${word}"`;
      button.setAttribute("aria-label", `Play word ${word}`);
      button.addEventListener("click", () => {
        speakText(word, 0.72);
      });
      coachPhrase.appendChild(button);
    });
    $("coachIpa").textContent = lesson.ipa || "";
    $("coachIpa").classList.toggle("hidden", !lesson.ipa);

    const hasShift = Boolean(lesson.indianHabit && lesson.americanGuide);
    $("accentShiftBox").classList.toggle("hidden", !hasShift);
    if (hasShift) {
      $("indianHabitText").textContent = lesson.indianHabit;
      $("americanGuideText").textContent = lesson.americanGuide;
    }

    $("coachTip").textContent = lesson.tip;

    const strip = $("syllableStrip");
    strip.innerHTML = "";
    (lesson.syllables || []).forEach((syl) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "syl-chip";
      const spoken = syl.replace(/\([^)]*\)/g, "").replace(/[-_]/g, " ").trim();
      chip.textContent = syl;
      chip.title = `Play ${spoken}`;
      chip.addEventListener("click", () => {
        speakText(spoken || syl, 0.72);
      });
      strip.appendChild(chip);
    });

    $("resultPanel").classList.add("hidden");
    $("selfRateRow").classList.add("hidden");
    $("aiFeedbackBox").classList.add("hidden");
    $("aiFeedbackBox").innerHTML = "";
    $("recordingStatus").textContent = "Tap mic and read the phrase aloud";
    closeCorrectionPractice();
    clearCanvas();
  }

  $("listenNormalBtn").addEventListener("click", () => {
    speakText(activeLessons[activeLessonIndex].phrase, 1.0);
  });

  $("listenSlowBtn").addEventListener("click", () => {
    speakText(activeLessons[activeLessonIndex].phrase, Number($("slowRate").value));
  });

  $("prevLessonBtn").addEventListener("click", () => {
    if (isRecording) return;
    if (activeLessonIndex > 0) {
      activeLessonIndex--;
      renderLesson();
    }
  });

  $("nextLessonBtn").addEventListener("click", () => {
    if (isRecording) return;
    if (activeLessonIndex < activeLessons.length - 1) {
      activeLessonIndex++;
      renderLesson();
    } else {
      $("backToCategoriesBtn").click();
    }
  });

  $("closeAiPhrasesBtn").addEventListener("click", () => {
    $("aiPhrasePanel").classList.add("hidden");
  });

  $("generatePhrasesBtn").addEventListener("click", async () => {
    if (!isAIConfigured()) return $("aiSettingsBtn").click();
    const lesson = activeLessons[activeLessonIndex];
    const panel = $("aiPhrasePanel");
    const results = $("aiPhraseResults");
    panel.classList.remove("hidden");
    results.innerHTML = `<p class="muted-label">Finding natural phrases for "${escapeHtml(lesson.focus)}"...</p>`;

    try {
      const text = await askAIText(
        `Create 4 natural, short ${languageName} practice phrases for this accent focus: "${lesson.focus}". ` +
        `Return ONLY a JSON array of objects: [{"phrase":"...","why":"..."}]. ` +
        `Use everyday vocabulary and explain pronunciation in English.`
      );
      const cleaned = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      let phrases = [];
      try { phrases = JSON.parse(cleaned); } catch (_) {
        phrases = cleaned.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 4).map((phrase) => ({ phrase, why: "Practice phrase" }));
      }
      results.innerHTML = "";
      phrases.slice(0, 4).forEach((item) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "ai-phrase-card";
        card.innerHTML = `<strong>${escapeHtml(item.phrase || "")}</strong><span>${escapeHtml(item.why || "Practice this phrase")}</span>`;
        card.addEventListener("click", () => {
          openCustomInCoach({
            id: "ai-" + Date.now(),
            phrase: item.phrase,
            tip: `AI phrase for ${lesson.focus}. ${item.why || ""}`
          });
          panel.classList.add("hidden");
        });
        results.appendChild(card);
      });
    } catch (err) {
      results.innerHTML = `<p class="muted-label">Could not generate phrases: ${escapeHtml(err.message)} Check your model in AI.</p>`;
    }
  });

  // --- Text Normalization & Pronunciation Scoring ---
  function normalizeWords(str) {
    return segments(str.normalize("NFC").toLocaleLowerCase(locale).replaceAll("’", "'"))
      .filter(item => item.isWordLike).map(item => item.segment);
  }

  function similarity(a, b) {
    if (a === b) return 1;
    if (!a.length || !b.length) return 0;
    if (Math.min(a.length,b.length) / Math.max(a.length,b.length) < .6 || Math.max(a.length,b.length) > 128) return 0;
    const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i++) dp[i][0] = i;
    for (let j = 0; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return 1 - dp[a.length][b.length] / Math.max(a.length, b.length);
  }

  function evaluateAttempt(targetText, spokenText) {
    const targetWords = normalizeWords(targetText);
    const spokenWords = normalizeWords(spokenText);
    return PracticeStudio.align(targetWords, spokenWords, similarity);
  }

  function recordProgress(lessonId, phrase, score) {
    const today = todayStr();
    const gap = PracticeStudio.logAttempt(state, activeLessons[activeLessonIndex], score, todayStr);
    $("scoreSub").textContent += gap ? " · Review in " + gap + (gap === 1 ? " day" : " days") : " · Review today";
    if (state.lastPracticeDate !== today) {
      const yesterday = todayStr(-1);
      state.streak = state.lastPracticeDate === yesterday ? state.streak + 1 : 1;
      state.lastPracticeDate = today;
      state.dailyCount = 0;
    }
    state.dailyCount += 1;
    state.scores[lessonId] = Math.max(state.scores[lessonId] || 0, score);
    state.history.unshift({
      lessonId,
      source: latestTranscript ? "Word match" : "Self-rated",
      phrase: phrase.length > 42 ? phrase.slice(0, 40) + "…" : phrase,
      score,
      date: today
    });
    state.history = state.history.slice(0, 25);
    saveState();
    $("streakCount").textContent = state.streak;
  }

  // --- Audio Recording + Visualizer + SpeechRecognition ---
  function clearCanvas() {
    const canvas = $("micCanvas");
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function drawVisualizer() {
    if (!isRecording || !analyser) return;
    const canvas = $("micCanvas");
    const ctx = canvas.getContext("2d");
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const bars = 28;
    const step = Math.floor(data.length / bars);
    const barW = (canvas.width - 20) / bars;

    for (let i = 0; i < bars; i++) {
      const val = data[i * step] / 255;
      const h = Math.max(4, val * (canvas.height - 8));
      const x = 10 + i * barW;
      const y = (canvas.height - h) / 2;
      ctx.fillStyle = `rgba(129, 140, 248, ${0.4 + val * 0.6})`;
      ctx.fillRect(x, y, Math.max(3, barW - 3), h);
    }
    rafId = requestAnimationFrame(drawVisualizer);
  }

  async function startRecording(mode) {
    if (speechBusy) return;
    if (isRecording) {
      stopActiveRecording();
      return;
    }

    stopPlayback();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alert("Microphone access requires HTTPS or localhost in your browser.");
      return;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      alert("Could not access microphone. Please allow mic permission in your browser settings.");
      return;
    }

    if (mode === "coach") userAudioBlobs.coach = null;
    activeMode = mode;
    isRecording = true;
    latestTranscript = "";
    audioChunks = [];
    recStartTime = Date.now();

    // Update UI
    setMicUI(mode, true);

    // Setup AudioContext visualizer for coach mode
    if (mode === "coach") {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioCtx();
        const src = audioCtx.createMediaStreamSource(mediaStream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        src.connect(analyser);
        drawVisualizer();
      } catch (_) {}
    }

    // MediaRecorder for playback
    try {
      mediaRecorder = new MediaRecorder(mediaStream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunks.push(e.data);
      };
      const capturedLesson = activeLessons[activeLessonIndex];
      mediaRecorder.onstop = async () => {
        const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || "audio/webm" });
        if (mode !== "coach") {
          if (userAudioUrls[mode]) URL.revokeObjectURL(userAudioUrls[mode]);
          userAudioUrls[mode] = URL.createObjectURL(blob);
        }
        userAudioBlobs[mode] = blob;
        const elapsed = Math.max(1, (Date.now() - recStartTime) / 1000);
        let failed = false;
        if (useWhisper()) {
          const buttons = ["recordBtn","freeRecordBtn","shadowRecordBtn","nextLessonBtn","prevLessonBtn"].filter(id => !$(id).disabled);
          buttons.forEach(id => $(id).disabled = true);
          try {
            latestTranscript = await transcribeRecording(blob);
          } catch {
            failed = true;
            latestTranscript = "";
          } finally {
            buttons.forEach(id => $(id).disabled = false);
          }
        }
        if (mode === "coach" && (capturedLesson !== activeLessons[activeLessonIndex] || $("coachView").classList.contains("hidden"))) return;
        onRecordingFinished(mode, elapsed);
        if (failed) {
          const status = {coach:"recordingStatus", free:"freeStatus", shadow:"shadowStatus"};
          $(status[mode]).textContent = "Whisper unavailable. Play back your recording or change speech settings.";
        }
      };
      mediaRecorder.start();
    } catch (_) {
      mediaRecorder = null;
    }

    // SpeechRecognition for transcription
    if (SpeechRecognitionAPI && !useWhisper()) {
      try {
        recognition = createRecognition();
        recognition.interimResults = true;
        recognition.continuous = mode !== "coach";

        recognition.onresult = (event) => {
          let text = "";
          for (let i = 0; i < event.results.length; i++) {
            text += event.results[i][0].transcript + " ";
          }
          latestTranscript = text.trim();
        };
        recognition.onerror = () => {};
        recognition.start();
      } catch (_) {
        recognition = null;
      }
    }
  }

  function stopActiveRecording() {
    if (!isRecording) return;
    isRecording = false;
    const mode = activeMode;
    setMicUI(mode, false);

    if (rafId) cancelAnimationFrame(rafId);
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (recognition) {
      try { recognition.stop(); } catch (_) {}
      recognition = null;
    }
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    } else {
      onRecordingFinished(mode);
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
  }

  function setMicUI(mode, recording) {
    if (mode === "coach") {
      $("recordBtn").classList.toggle("recording", recording);
      $("nextLessonBtn").disabled = recording;
      $("prevLessonBtn").disabled = recording || activeLessonIndex === 0;
      $("micIcon").innerHTML = recording
        ? '<rect x="7" y="7" width="10" height="10" rx="2"/>'
        : '<use href="#icon-mic"/>';
      $("recordingStatus").textContent = recording
        ? (correctionMode ? `Repeat: "${correctionWord}"` : "Listening… tap again to finish")
        : "Processing…";
    } else if (mode === "shadow") {
      $("shadowRecordBtn").classList.toggle("recording", recording);
      $("shadowMicIcon").innerHTML = recording
        ? '<rect x="7" y="7" width="10" height="10" rx="2"/>'
        : '<use href="#icon-mic"/>';
      $("shadowStatus").textContent = recording ? "Recording… tap to stop" : "Analyzing…";
    } else if (mode === "free") {
      $("freeRecordBtn").classList.toggle("recording", recording);
      $("freeMicIcon").innerHTML = recording
        ? '<rect x="7" y="7" width="10" height="10" rx="2"/>'
        : '<use href="#icon-mic"/>';
      $("freeStatus").textContent = recording ? "Speak freely… tap to stop" : "Analyzing…";
    }
  }

  function onRecordingFinished(mode, durationSec = Math.max(1, (Date.now() - recStartTime) / 1000)) {

    if (mode === "coach") {
      const lesson = activeLessons[activeLessonIndex];
      $("recordingStatus").textContent = "Tap mic to try again";
      $("resultPanel").classList.remove("hidden");


      if (correctionMode && correctionWord) {
        if (latestTranscript) {
          const target = normalizeWords(correctionWord)[0] || correctionWord;
          const spoken = normalizeWords(latestTranscript);
          let best = 0;
          spoken.forEach((word) => {
            best = Math.max(best, similarity(target, word));
          });
          const score = Math.round(best * 100);
          if (score >= 85) {
            $("correctionStatus").textContent = `Clear! "${correctionWord}" sounded close enough.`;
            $("correctionStatus").className = "correction-status clear";
            markCurrentWordClear(false);
          } else {
            $("correctionStatus").textContent =
              `Heard "${latestTranscript}". Try again slowly, or use the listen button.`;
            $("correctionStatus").className = "correction-status retry";
          }
        } else {
          $("correctionStatus").textContent =
            "No speech detected. Tap the mic, pause briefly, and repeat just the word.";
          $("correctionStatus").className = "correction-status retry";
        }
        return;
      }

      studio.take(userAudioBlobs.coach);
      if ($("tab-practice").classList.contains("active")) $("resultPanel").scrollIntoView({block:"start"});
      if (latestTranscript) {
        $("selfRateRow").classList.add("hidden");
        const { score, tokens } = evaluateAttempt(lesson.phrase, latestTranscript);
        displayCoachScore(score, tokens, `Heard: "${latestTranscript}"`);
        recordProgress(lesson.id, lesson.phrase, score);
      } else {
        $("scoreValue").textContent = "--";
        $("scoreBadge").className = "score-badge warn";
        $("scoreVerdict").textContent = "Listen & self-check";
        $("scoreSub").textContent = "Play your recording to compare";
        $("wordDiffBox").innerHTML = "";
        $("transcriptLine").textContent = "";
        $("selfRateRow").classList.remove("hidden");
      }

      if (isAIConfigured() && userAudioBlobs.coach) {
        analyzeWithAI(lesson, userAudioBlobs.coach, latestTranscript);
      } else {
        $("aiFeedbackBox").classList.add("hidden");
      }
    } else if (mode === "shadow") {
      const passage = DATA.shadowingPassages[activePassageIndex];
      $("shadowStatus").textContent = "Tap mic to retry";
      $("shadowResult").classList.remove("hidden");
      $("playShadowAudioBtn").classList.toggle("hidden", !userAudioUrls.shadow);

      if (latestTranscript) {
        const { score, tokens } = evaluateAttempt(passage.text, latestTranscript);
        const wordCount = normalizeWords(latestTranscript).length;
        const wpm = Math.round((wordCount / durationSec) * 60);
        $("shadowAccuracy").textContent = `${score}%`;
        $("shadowWpm").textContent = wpm;
        renderWordTokens($("shadowWordDiff"), tokens);
      } else {
        $("shadowAccuracy").textContent = "--%";
        $("shadowWpm").textContent = "--";
        $("shadowWordDiff").innerHTML = `<span class="muted-label">Speech-to-text unavailable; listen to your recording below.</span>`;
      }
    } else if (mode === "free") {
      $("freeStatus").textContent = "Tap mic to record another";
      $("freeResult").classList.remove("hidden");
      $("playFreeAudioBtn").classList.toggle("hidden", !userAudioUrls.free);

      if (latestTranscript) {
        const words = normalizeWords(latestTranscript);
        const wpm = Math.round((words.length / durationSec) * 60);
        const fillerRegex = /\b(um|uh|like|basically|actually|literally|you know)\b/gi;
        const fillers = (latestTranscript.match(fillerRegex) || []).length;
        $("freeWpm").textContent = wpm;
        $("freeFillers").textContent = fillers;
        $("freeTranscript").textContent = `"${latestTranscript}"`;
      } else {
        $("freeWpm").textContent = "--";
        $("freeFillers").textContent = "--";
        $("freeTranscript").textContent = "Speech-to-text unavailable in this browser; listen to your recording below.";
      }
    }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = reader.result || "";
        resolve(res.split(",")[1] || "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function analyzeWithAI(lesson, audioBlob, transcriptHint) {
    const config = getAIConfig();
    if (!isAIConfigured(config)) return;

    const box = $("aiFeedbackBox");
    box.classList.remove("hidden");
    box.innerHTML = `<div class="ai-header"><span>✨ AI Coach</span><span>Listening to your audio…</span></div>`;

    try {
      const audioEnabled = config.provider === "gemini";
      const base64Audio = audioEnabled ? await blobToBase64(audioBlob) : null;
      const cleanMime = (audioBlob.type || "audio/webm").split(";")[0];

      const prompt = !audioEnabled ? `Coach ${languageName} pronunciation using text only.
Target: ${lesson.phrase}. Focus: ${lesson.focus}. Transcript: ${transcriptHint || "unavailable"}.
Never claim to hear audio or score pronunciation. Return only JSON with a nextTip string
and corrections array of {word, sound, issue, fix} for potential challenges.` :
      `You are an expert ${languageName} pronunciation coach.
Listen carefully to the attached audio recording where the user is trying to say:
"${lesson.phrase}"
Focus area: ${lesson.focus}
${transcriptHint ? `Speech-to-text heard: "${transcriptHint}"` : ""}

Evaluate clarity, pronunciation and rhythm in ${languageName} (${locale}). Respect dialect variation. Explain in English.
Respond ONLY with valid JSON matching this schema:
{
  "score": <integer 0-100 for intelligibility>,
  "strength": "<1 short sentence praising what sounded good>",
  "corrections": [
    {
      "word": "<specific word from phrase>",
      "sound": "<target sound or rhythm>",
      "issue": "<what you heard>",
      "fix": "<exact mouth/tongue instruction for clearer speech>"
    }
  ],
  "nextTip": "<1 concise actionable tip for their next attempt>"
}
Keep corrections to the top 1-3 most impactful items. If pronunciation was near-native, corrections can be empty [].`;

      const rawText = await askAIText(prompt, config, audioEnabled ? { mimeType: cleanMime, data: base64Audio } : null);
      const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      const ai = JSON.parse(cleaned);

      if (userAudioBlobs.coach !== audioBlob || activeLessons[activeLessonIndex] !== lesson) return;
      const audioScore = audioEnabled && Number.isFinite(ai.score) && ai.score >= 0 && ai.score <= 100
        ? " · " + Math.round(ai.score) + "/100" : "";

      const corrHtml = (ai.corrections || []).map((c) => `
        <div class="ai-corr-item">
          <div class="ai-corr-top">
            <button class="ai-word-practice" type="button" data-ai-word="${escapeHtml(c.word || "")}">
              "${escapeHtml(c.word || "")}"
            </button>
            <span class="ai-sound-tag">${escapeHtml(c.sound || "Accent")}</span>
          </div>
          <div>${escapeHtml(c.issue || "")} → <strong>${escapeHtml(c.fix || "")}</strong></div>
        </div>
      `).join("");

      box.innerHTML = `
        <div class="ai-header">
          <span><svg class="icon"><use href="#icon-spark"/></svg> AI Pronunciation Coach</span>
          <span>${audioEnabled ? "Gemini audio" + audioScore : "Text tips"}</span>
        </div>
        ${ai.strength ? `<p class="ai-strength">✓ ${escapeHtml(ai.strength)}</p>` : ""}
        <div class="ai-correction-list">${corrHtml}</div>
        ${ai.nextTip ? `<p class="ai-next-tip"><strong>Next try:</strong> ${escapeHtml(ai.nextTip)}</p>` : ""}
      `;
      box.querySelectorAll("[data-ai-word]").forEach((button) => {
        button.addEventListener("click", () => openCorrectionPractice(button.dataset.aiWord));
      });
    } catch (err) {
      if (userAudioBlobs.coach !== audioBlob || activeLessons[activeLessonIndex] !== lesson) return;
      box.innerHTML = `
        <div class="ai-header"><span>✨ AI Coach</span></div>
        <p class="ai-next-tip">Could not reach ${escapeHtml(config.provider)} AI (${escapeHtml(err.message)}). Check the endpoint, model, and key in AI.</p>
      `;
    }
  }

  function renderWordTokens(container, tokens) {
    container.innerHTML = "";
    tokens.forEach((t) => {
      if (t.status === "miss" || t.status === "close") {
        const group = document.createElement("div");
        group.className = `word-practice-token ${t.status}`;

        const wordButton = document.createElement("button");
        wordButton.type = "button";
        wordButton.className = "word-practice-name";
        wordButton.textContent = t.word;
        wordButton.title = `Practice "${t.word}"`;
        wordButton.addEventListener("click", () => openCorrectionPractice(t.word));

        const listenButton = document.createElement("button");
        listenButton.type = "button";
        listenButton.className = "word-practice-listen";
        listenButton.setAttribute("aria-label", `Play word ${t.word}`);
        listenButton.title = `Play "${t.word}"`;
        listenButton.innerHTML = '<svg class="icon"><use href="#icon-listen"/></svg>';
        listenButton.addEventListener("click", (event) => {
          event.stopPropagation();
          speakText(t.word, 0.72);
        });

        group.append(wordButton, listenButton);
        container.appendChild(group);
        return;
      }

      const span = document.createElement("span");
      span.className = `word-token ${t.status}`;
      span.textContent = t.word;
      container.appendChild(span);
    });
  }

  function stopRepeatLoop() {
    if (repeatLoopTimer) {
      window.clearInterval(repeatLoopTimer);
      repeatLoopTimer = null;
    }
    $("autoRepeatBtn").textContent = "🔁 Repeat Loop";
  }

  function openCorrectionPractice(word) {
    stopRepeatLoop();
    correctionMode = true;
    correctionWord = word;
    $("missedWordsPanel").classList.remove("hidden");
    $("correctionWord").textContent = word;
    $("missedWordPhraseInput").value =
      activeLessons[activeLessonIndex] &&
      activeLessons[activeLessonIndex].phrase.includes(word)
        ? activeLessons[activeLessonIndex].phrase
        : word;
    $("practiceMissedWordPhraseBtn").classList.add("hidden");
    $("markWordClearBtn").textContent = "✓ I cleared it";
    $("correctionStatus").textContent =
      `Listen, then tap the mic and repeat "${word}" until it is clear.`;
    $("correctionStatus").className = "correction-status";
    speakText(word, 0.75);
    $("missedWordsPanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function closeCorrectionPractice() {
    stopRepeatLoop();
    correctionMode = false;
    correctionWord = "";
    $("missedWordsPanel").classList.add("hidden");
  }

  function markCurrentWordClear(moveToNext = true) {
    const cleared = correctionWord;
    missedWords = missedWords.filter((word) =>
      normalizeWords(word)[0] !== normalizeWords(cleared)[0]
    );

    const nextWord = missedWords[0];
    if (moveToNext && nextWord) {
      openCorrectionPractice(nextWord);
    } else if (!nextWord) {
      stopRepeatLoop();
      correctionMode = false;
      $("correctionStatus").textContent = `All listed missed words cleared! "${cleared}" is complete.`;
      $("correctionStatus").className = "correction-status clear";
      $("markWordClearBtn").textContent = "✓ Cleared";
    }
  }

  function updateMissedWords(tokens) {
    missedWords = tokens
      .filter((token) => token.status === "miss" || token.status === "close")
      .map((token) => token.word);

    if (!missedWords.length) {
      closeCorrectionPractice();
      return;
    }

    const panel = $("missedWordsPanel");
    if (panel.classList.contains("hidden")) {
      $("correctionStatus").textContent =
        `${missedWords.length} word(s) need practice. Tap a red or amber word to begin.`;
    }
  }

  function displayCoachScore(score, tokens, transcriptMsg) {
    $("scoreValue").textContent = score;
    const badge = $("scoreBadge");
    badge.className = "score-badge" + (score >= 85 ? "" : score >= 65 ? " warn" : " low");
    $("scoreVerdict").textContent =
      score >= 90 ? "Strong word match" :
      score >= 75 ? "Nearly every word matched" :
      score >= 55 ? "Good try — check red words" : "Slow down & try again";
    $("scoreSub").textContent = "Word match" + (tokens.some(t => t.status !== "ok") ? " · Tap a missed word to practice" : "");
    renderWordTokens($("wordDiffBox"), tokens);
    updateMissedWords(tokens);
    $("transcriptLine").textContent = transcriptMsg;
  }

  // Self-rate buttons
  document.querySelectorAll("[data-self-score]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const score = Number(btn.dataset.selfScore);
      const lesson = activeLessons[activeLessonIndex];
      $("scoreValue").textContent = score;
      $("scoreBadge").className = "score-badge" + (score >= 85 ? "" : score >= 65 ? " warn" : " low");
      $("scoreVerdict").textContent = "Self-rated";
      $("scoreSub").textContent = "Your own rating";
      recordProgress(lesson.id, lesson.phrase, score);
      $("selfRateRow").classList.add("hidden");
    });
  });

  // Playback buttons
  function playAudio(url) {
    if (!url) return;
    stopPlayback();
    playingAudio = new Audio(url);
    playingAudio.play().catch(() => {});
  }

  $("playShadowAudioBtn").addEventListener("click", () => playAudio(userAudioUrls.shadow));
  $("playFreeAudioBtn").addEventListener("click", () => playAudio(userAudioUrls.free));

  $("listenCorrectionBtn").addEventListener("click", () => {
    if (correctionWord) {
      speakText(correctionWord, 0.75);
    }
  });

  $("autoRepeatBtn").addEventListener("click", () => {
    if (repeatLoopTimer) {
      stopRepeatLoop();
      return;
    }
    if (!correctionWord) return;
    speakText(correctionWord, 0.75);
    repeatLoopTimer = window.setInterval(() => {
      if (correctionMode && correctionWord) speakText(correctionWord, 0.75);
    }, 2200);
    $("autoRepeatBtn").textContent = "⏹ Stop Repeat";
  });

  $("closeCorrectionBtn").addEventListener("click", closeCorrectionPractice);

  $("markWordClearBtn").addEventListener("click", () => {
    if (!correctionWord) return;
    stopRepeatLoop();
    markCurrentWordClear(true);
  });

  $("missedWordPhraseInput").addEventListener("input", () => {
    $("practiceMissedWordPhraseBtn").classList.add("hidden");
  });

  $("saveMissedWordPhraseBtn").addEventListener("click", () => {
    const phrase = $("missedWordPhraseInput").value.trim();
    if (!phrase) {
      $("correctionStatus").textContent = "Enter or change the phrase before adding it.";
      $("correctionStatus").className = "correction-status retry";
      return;
    }

    const existing = state.customLessons.find((item) =>
      normalizeWords(item.phrase).join(" ") === normalizeWords(phrase).join(" ")
    );
    if (!existing) {
      state.customLessons.unshift({
        id: "custom-" + Date.now(),
        phrase,
        tip: `Focus on the word "${correctionWord}". Listen, pause, and repeat it clearly.`
      });
      saveState();
      renderCustomList();
    }

    $("correctionStatus").textContent = `"${phrase}" is saved to My Practice List.`;
    $("correctionStatus").className = "correction-status clear";
    $("practiceMissedWordPhraseBtn").classList.remove("hidden");
  });

  $("practiceMissedWordPhraseBtn").addEventListener("click", () => {
    const phrase = $("missedWordPhraseInput").value.trim();
    if (!phrase) return;
    openCustomInCoach({
      id: "custom-" + Date.now(),
      phrase,
      tip: `Focus on "${correctionWord}" and repeat the phrase until it feels natural.`
    });
  });

  $("recordBtn").addEventListener("click", () => startRecording("coach"));
  $("shadowRecordBtn").addEventListener("click", () => startRecording("shadow"));
  $("freeRecordBtn").addEventListener("click", () => startRecording("free"));

  // --- Fluency Tab ---
  $("modeShadowBtn").addEventListener("click", () => {
    $("modeShadowBtn").classList.add("active");
    $("modeFreeBtn").classList.remove("active");
    $("shadowingPanel").classList.remove("hidden");
    $("freeSpeakPanel").classList.add("hidden");
  });

  $("modeFreeBtn").addEventListener("click", () => {
    $("modeFreeBtn").classList.add("active");
    $("modeShadowBtn").classList.remove("active");
    $("freeSpeakPanel").classList.remove("hidden");
    $("shadowingPanel").classList.add("hidden");
  });

  function renderShadowing() {
    $("modeShadowBtn").disabled = !DATA.shadowingPassages.length;
    if (!DATA.shadowingPassages.length) {
      $("modeFreeBtn").click();
      return;
    }
    if (!DATA.shadowingPassages[activePassageIndex]) activePassageIndex = 0;
    const sel = $("passageSelector");
    sel.innerHTML = "";
    DATA.shadowingPassages.forEach((p, idx) => {
      const btn = document.createElement("button");
      btn.className = "passage-pill" + (idx === activePassageIndex ? " active" : "");
      btn.textContent = p.title;
      btn.addEventListener("click", () => {
        activePassageIndex = idx;
        $("shadowResult").classList.add("hidden");
        if (passageRepeatTimer) {
          window.clearTimeout(passageRepeatTimer);
          passageRepeatTimer = null;
          $("repeatPassageBtn").innerHTML = '<svg class="icon"><use href="#icon-repeat"/></svg> Repeat 3 times';
        }
        renderShadowing();
      });
      sel.appendChild(btn);
    });

    const cur = DATA.shadowingPassages[activePassageIndex];
    $("passageLevel").textContent = cur.level;
    $("passageTargetWpm").textContent = cur.targetWpm ? `Target: ${cur.targetWpm} WPM` : "Repeat at your own pace";
    $("passageTitle").textContent = cur.title;
    $("passageText").textContent = cur.text;
  }

  $("listenPassageBtn").addEventListener("click", () => {
    speakText(DATA.shadowingPassages[activePassageIndex].text, 0.95);
  });

  $("listenPassageSlowBtn").addEventListener("click", () => {
    speakText(DATA.shadowingPassages[activePassageIndex].text, 0.68);
  });

  $("repeatPassageBtn").addEventListener("click", () => {
    if (passageRepeatTimer) {
      window.clearTimeout(passageRepeatTimer);
      passageRepeatTimer = null;
      $("repeatPassageBtn").innerHTML = '<svg class="icon"><use href="#icon-repeat"/></svg> Repeat 3 times';
      return;
    }

    const text = DATA.shadowingPassages[activePassageIndex].text;
    let remaining = 3;
    const playRound = () => {
      if (remaining <= 0) {
        passageRepeatTimer = null;
        $("repeatPassageBtn").innerHTML = '<svg class="icon"><use href="#icon-repeat"/></svg> Repeat 3 times';
        return;
      }
      remaining--;
      $("repeatPassageBtn").innerHTML = `<svg class="icon"><use href="#icon-repeat"/></svg> Round ${3 - remaining} of 3`;
      speakText(text, 0.72);
      passageRepeatTimer = window.setTimeout(playRound, 9000);
    };
    playRound();
  });

  function renderFreePrompt() {
    $("freePromptText").textContent = DATA.freeSpeakPrompts[activePromptIndex];
  }

  $("newPromptBtn").addEventListener("click", () => {
    activePromptIndex = (activePromptIndex + 1) % DATA.freeSpeakPrompts.length;
    $("freeResult").classList.add("hidden");
    renderFreePrompt();
  });

  // --- Custom List Tab ---
  function appendLiveAiMessage(role, text) {
    const box = $("liveAiMessages");
    box.querySelector(".muted-label")?.remove();
    const message = document.createElement("div");
    message.className = `live-ai-message ${role}`;
    message.textContent = text;
    box.appendChild(message);
    box.scrollTop = box.scrollHeight;
  }

  async function sendLiveAiMessage(text) {
    const value = (text || "").trim();
    if (!value) return;
    appendLiveAiMessage("user", value);
    $("liveAiInput").value = "";
    appendLiveAiMessage("ai", "Thinking...");

    try {
      const response = await askAIText(
        `You are a friendly ${languageName} pronunciation coach. Help the user practice: "${value}". ` +
        `Give 1 short model sentence, 2 or 3 mouth/rhythm tips, and one suggested next attempt.`
      );
      const pending = $("liveAiMessages").lastElementChild;
      if (pending) pending.remove();
      appendLiveAiMessage("ai", response || "Try saying the word slowly, then naturally.");
    } catch (err) {
      const pending = $("liveAiMessages").lastElementChild;
      if (pending) pending.remove();
      appendLiveAiMessage("ai", `AI setup is needed: ${err.message}`);
    }
  }

  $("liveAiSendBtn").addEventListener("click", () => sendLiveAiMessage($("liveAiInput").value));
  $("liveAiInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") sendLiveAiMessage($("liveAiInput").value);
  });

  $("liveAiMicBtn").addEventListener("click", () => {
    if (useWhisper()) {
      appendLiveAiMessage("ai", "Whisper is enabled for practice recordings. Type your coaching question here.");
      $("liveAiInput").focus();
      return;
    }
    if (!SpeechRecognitionAPI) {
      appendLiveAiMessage("ai", "Live microphone recognition is not supported in this browser.");
      return;
    }
    const recognition = createRecognition();
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      sendLiveAiMessage(event.results[0][0].transcript);
    };
    recognition.onerror = () => appendLiveAiMessage("ai", "I could not hear that. Try again.");
    try { recognition.start(); } catch (_) {}
  });

  $("customForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const phrase = $("customPhraseInput").value.trim();
    const tip = $("customTipInput").value.trim();
    if (!phrase) return;
    state.customLessons.unshift({
      id: "custom-" + Date.now(),
      phrase,
      tip
    });
    saveState();
    $("customPhraseInput").value = "";
    $("customTipInput").value = "";
    renderCustomList();
  });

  function renderCustomList() {
    const list = $("customList");
    list.innerHTML = "";
    if (!state.customLessons.length) {
      list.innerHTML = `<p class="muted-label">Add any word, name, or sentence you want to master.</p>`;
      return;
    }
    state.customLessons.forEach((item) => {
      const row = document.createElement("div");
      row.className = "custom-item";
      row.innerHTML = `
        <div>
          <div class="custom-item-text">${escapeHtml(item.phrase)}</div>
          ${item.tip ? `<div class="custom-item-note">${escapeHtml(item.tip)}</div>` : ""}
        </div>
        <div class="custom-item-actions">
          <button class="chip-btn practice-custom">Practice</button>
          <button class="ghost-btn edit-custom" title="Edit phrase">Edit</button>
          <button class="ghost-btn delete-custom" title="Delete">✕</button>
        </div>
      `;
      row.querySelector(".practice-custom").addEventListener("click", () => openCustomInCoach(item));
      row.querySelector(".edit-custom").addEventListener("click", () => {
        const nextPhrase = window.prompt("Change this practice phrase:", item.phrase);
        if (nextPhrase === null) return;
        const phrase = nextPhrase.trim();
        if (!phrase) return;
        state.review = state.review.filter(row => row.id !== item.id);
        item.phrase = phrase;
        saveState();
        renderCustomList();
      });
      row.querySelector(".delete-custom").addEventListener("click", () => {
        state.customLessons = state.customLessons.filter((c) => c.id !== item.id);
        state.review = state.review.filter(row => row.id !== item.id);
        saveState();
        renderCustomList();
      });
      list.appendChild(row);
    });
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  // --- Progress Tab ---
  function renderProgress() {
    studio.progress();
    $("statStreak").textContent = state.streak;
    $("statTotal").textContent = state.attempts;
    const avg = state.history.length
      ? Math.round(state.history.reduce((a, b) => a + b.score, 0) / state.history.length)
      : null;
    $("statAvg").textContent = avg !== null ? `${avg}%` : "--%";
    $("statMastered").textContent = Object.values(state.scores).filter((s) => s >= 85).length;

    const hist = $("historyList");
    hist.innerHTML = "";
    if (!state.history.length) {
      hist.innerHTML = `<p class="muted-label">No attempts yet. Try a phrase in Practice!</p>`;
      return;
    }
    state.history.slice(0, 12).forEach((h) => {
      const row = document.createElement("div");
      row.className = "history-row";
      row.innerHTML = `
        <span><span dir="auto">${escapeHtml(h.phrase)}</span><small class="attempt-meta">${escapeHtml(h.date)}${h.source ? " · " + escapeHtml(h.source) : ""}</small></span>
        <strong>${h.score}%</strong>
      `;
      hist.appendChild(row);
    });
  }

  $("resetProgressBtn").addEventListener("click", () => {
    if (confirm("Reset streaks, scores and history for " + languageName + "?")) {
      state = {
        goal: state.goal,
        micLang: state.micLang,
        streak: 0,
        lastPracticeDate: null,
        dailyCount: 0,
        scores: {},
        history: [],
        customLessons: state.customLessons
      };
      saveState();
      renderProgress();
      renderCategories();
    }
  });

  // --- Init ---
  for (const id of ["passageText","customPhraseInput","freeTranscript","missedWordPhraseInput","correctionWord"]) {
    $(id).dir = "auto";
    $(id).lang = locale;
  }
  if (language !== "en") {
    $("freeFillers").closest(".metric-box").classList.add("hidden");
    $("liveAiInput").placeholder = "Ask about a word in " + languageName;
  }
  updateAiStatusUI();
  renderCategories();
  renderShadowing();
  renderFreePrompt();
})();
