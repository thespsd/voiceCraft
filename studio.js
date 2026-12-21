// Review scheduling and activity data stay in the current language's state.
const PracticeStudio = (() => {
  // Each take has its own speech history. Whisper only returns text after stop.
  function practiceEndpoint(target) {
    let started, lastVoice, heard = false;
    return {
      transcript(words, final) {
        if (!target.length || words.length < target.length) return false;
        return final || target.every((word, i) => words[words.length - target.length + i] === word);
      },
      audio(samples, now) {
        let power = 0;
        for (const sample of samples) power += sample * sample;
        if (power / samples.length > 0.015 ** 2) {
          if (lastVoice === undefined || now - lastVoice > 150) started = now;
          lastVoice = now;
          if (now - started >= 90) heard = true;
        }
        return heard && now - lastVoice >= 1200;
      }
    };
  }

  // Align target words with the transcript in order. A spoken token can earn credit once.
  function align(target, spoken, similarity) {
    const tokens = target.map(word => ({word, status:"miss"}));
    if (!target.length || !spoken.length) return {score:0, tokens};
    const scores = Array.from({length:target.length+1}, () => new Uint32Array(spoken.length+1));
    for (let i=1; i<=target.length; i++) {
      for (let j=1; j<=spoken.length; j++) {
        const a = target[i-1], b = spoken[j-1];
        const points = a === b ? 100 : (similarity(a,b) >= .6 ? 65 : 0);
        scores[i][j] = Math.max(scores[i-1][j], scores[i][j-1], scores[i-1][j-1]+points);
      }
    }
    let i = target.length, j = spoken.length;
    const score = Math.round(scores[i][j] / i);
    while (i && j) {
      if (scores[i][j] === scores[i-1][j]) i--;
      else if (scores[i][j] === scores[i][j-1]) j--;
      else {
        tokens[i-1].status = target[i-1] === spoken[j-1] ? "ok" : "close";
        i--;
        j--;
      }
    }
    return {score, tokens};
  }

  function migrate(state) {
    state.review ||= [];
    state.attempts ??= state.history.length;
    if (!state.days) {
      state.days = {};
      for (const row of state.history) state.days[row.date] = (state.days[row.date] || 0) + 1;
      if (state.lastPracticeDate && state.dailyCount) {
        state.days[state.lastPracticeDate] = state.dailyCount;
      }
      state.attempts = Object.values(state.days).reduce((sum, n) => sum + n, 0);
    }
  }

  function logAttempt(state, lesson, score, date) {
    migrate(state);
    const today = date();
    state.attempts++;
    state.days[today] = (state.days[today] || 0) + 1;
    for (const day of Object.keys(state.days)) if (day < date(-30)) delete state.days[day];
    const old = state.review.find(row => row.id === lesson.id);
    const early = old && old.due > today && score >= 85;
    const level = score < 85 ? 0 : early ? old.level : Math.min((old?.level || 0) + 1, 5);
    const gap = early ? Math.round((Date.parse(old.due)-Date.parse(today))/86400000) :
      [0, 1, 3, 7, 14, 30][level];
    const entry = {
      id: lesson.id, phrase: lesson.phrase, tip: lesson.tip, focus: lesson.focus,
      level, score, due: date(gap)
    };
    state.review = [entry, ...state.review.filter(row => row.id !== lesson.id)].slice(0, 150);
    return gap;
  }

  function mount(api) {
    const { $, current, date, speak, start, language, locale, normalize, save } = api;
    const dialog = $("practiceDialog");
    const body = $("practiceBody");
    let generation = 0;
    let voiceInput;
    function stopVoice() {
      api.stopPlayback();
      voiceInput?.abort();
      voiceInput = null;
    }
    function panel(title) {
      generation++;
      stopVoice();
      $("practiceTitle").textContent = title;
      body.replaceChildren();
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
    }
    $("closePractice").onclick = () => dialog.close();
    dialog.addEventListener("close", () => {
      generation++;
      stopVoice();
    });
    function element(tag, text, cls = "", parent = body) {
      const el = document.createElement(tag);
      el.className = cls;
      el.textContent = text;
      parent.append(el);
      return el;
    }
    const note = text => element("p", text, "panel-note");
    function action(label, fn, cls = "studio-choice", parent) {
      const button = element("button", label, cls, parent);
      button.onclick = fn;
      return button;
    }
    function launch(title, lessons) {
      dialog.close();
      start({title, badge: title, lessons});
    }
    const asLesson = row => ({...row, syllables: normalize(row.phrase)});
    function reviews() {
      return [...current().review].sort((a,b) => a.due.localeCompare(b.due) || a.score - b.score);
    }
    function due() { return reviews().filter(row => row.due <= date()); }
    function reviewPanel() {
      panel("Phrase review");
      const all = reviews();
      const ready = due();
      if (!all.length) {
        note("Record and score a phrase to start your review list. Tricky phrases return first.");
        action("Start daily practice", () => {
          dialog.close();
          document.querySelector('[data-tab="practice"]').click();
          $("startDaily").click();
        });
        return;
      }
      note(ready.length ? ready.length + " due today. Stronger phrases return after longer breaks." :
        "All caught up. Pick a phrase below for an early review.");
      if (ready.length) action("Practice " + Math.min(5, ready.length) + " due now →",
        () => launch("Review", ready.slice(0,5).map(asLesson)), "action-btn primary full-width");
      for (const row of all) {
        const btn = action("", () => launch("Review", [asLesson(row)]));
        element("small", (row.due <= date() ? "Due now" : "Next · " + row.due) + " · " + row.score + "%", "", btn);
        element("span", row.phrase, "", btn).dir = "auto";
      }
    }
    $("reviewBtn").onclick = $("progressReview").onclick = reviewPanel;
    function dashboard() {
      migrate(current());
      const count = due().length;
      $("dueCount").textContent = count ? count + " due now" : current().review.length ? "Caught up" : "Your phrases";
      $("reviewBtn").classList.toggle("has-due", count > 0);
      $("goalSelect").value = current().goal || 5;
    }

    function progress() {
      const state = current();
      migrate(state);
      const chart = $("weekChart");
      chart.replaceChildren();
      const week = Array.from({length:7}, (_,i) => date(i-6));
      const counts = week.map(day => state.days[day] || 0);
      const goal = state.goal || 5;
      const peak = Math.max(goal, ...counts);
      week.forEach((day,i) => {
        const label = new Date(day + "T12:00:00").toLocaleDateString("en", {weekday:"short"});
        const col = element("div", "", counts[i] >= goal ? "hit" : "", chart);
        col.title = day + " · " + counts[i] + " attempts";
        element("b", counts[i], "", col);
        const track = element("div", "", "week-track", col);
        element("i", "", "", track).style.height = 100 * counts[i] / peak + "%";
        element("small", label, "", col);
      });
      const active = counts.filter(n => n > 0).length;
      const attempts = counts.reduce((a,b) => a+b,0);
      const hits = counts.filter(n => n >= goal).length;
      $("weekNote").textContent = active + (active === 1 ? " active day" : " active days") +
        " · " + attempts + (attempts === 1 ? " attempt" : " attempts") +
        " · Goal reached on " + hits + " of 7 days";
      $("progressReview").textContent = due().length ? "Review due phrases (" + due().length + ")" : "View phrase review";
    }

    // Each round plays one hidden word. The learner can replay either contrast after answering.
    const contrasts = {
      en: [["vest","west"],["ship","sheep"],["rice","lice"],["thin","tin"],["fan","van"],["seat","sit"],["coat","goat"],["light","right"],["cap","cab"],["three","tree"]],
      es: [["pero","perro"],["caro","carro"],["pala","bala"],["casa","cama"],["peso","beso"],["piso","paso"]],
      fr: [["tu","tout"],["rue","roue"],["pain","pont"],["beau","bon"],["peur","père"]],
      de: [["Stadt","Staat"],["Beet","Bett"],["fühlen","füllen"],["Höhle","Hölle"],["Ofen","offen"]],
      hi: [["कल","काल"],["पल","फल"],["ताल","थाल"],["दिन","दीन"],["बाल","भाल"]]
    };
    const cues = {
      vest: "For V, touch your lower lip to your upper teeth. Round your lips for W.",
      ship: "Relax your lips for ship. Spread them slightly and hold the vowel in sheep.",
      rice: "For R, keep the tongue tip clear of the roof of your mouth. For L, touch the ridge behind your upper teeth.",
      thin: "Let air pass the tongue tip for TH. Stop the airflow briefly for T.",
      fan: "Keep the same lip position. Add a gentle buzz in your throat for V.",
      seat: "Hold the vowel in seat. Keep sit short and relaxed.",
      coat: "Listen for the puff of air at the start of coat. Use less air for goat.",
      light: "Touch the ridge behind your upper teeth for L. Keep the tongue tip off it for R.",
      cap: "Listen for a shorter vowel before P and a longer vowel before B.",
      three: "Start three with a gentle stream of air. Start tree with a brief release."
    };
    function shuffle(items) {
      const a = [...items];
      for (let i=a.length-1; i>0; i--) {
        const j = Math.floor(Math.random()*(i+1));
        [a[i],a[j]] = [a[j],a[i]];
      }
      return a;
    }
    function earTraining() {
      panel("Listening challenge");
      if (!api.hasVoice()) {
        note("No matching reading voice detected. Add a voice for this language in your device settings, then try again.");
        action("Language settings", () => { dialog.close(); $("languageBtn").click(); });
        return;
      }
      const words = shuffle([...new Set(api.pool().flatMap(item => normalize(item.phrase)))]);
      if (!contrasts[language] && words.length < 2) {
        note("Add at least two different words to My List to play.");
        return;
      }
      const pairs = contrasts[language] ? shuffle(contrasts[language]).slice(0,5) :
        Array.from({length:5}, (_,i) => [words[i%words.length],words[(i+1)%words.length]]);
      let score = 0;
      const missed = [];
      function round(i) {
        panel("Listening challenge");
        if (i === pairs.length) {
          element("h2", score + " / 5 correct", "ear-score");
          note(missed.length ? "Try saying these words aloud. Listen for the difference before you repeat." : "You caught every word. Try a new set.");
          if (missed.length) action("Practice missed words", () => launch("Listening review", missed));
          action("Play again", earTraining);
          return;
        }
        const options = shuffle(pairs[i]);
        const target = options[Math.floor(Math.random()*2)];
        note("Round " + (i+1) + " of 5 · " + score + " correct");
        element("h3", "Which word did you hear?");
        const play = rate => speak(target,rate);
        const bar = element("div", "", "tool-row");
        action("▶ Replay", () => play(1), "chip-btn", bar);
        action("Slow", () => play(.7), "chip-btn", bar);
        const grid = element("div","","ear-grid");
        const feedback = note("");
        feedback.setAttribute("role","status");
        let answered = false;
        const buttons = options.map(word => action(word, () => {
          if (answered) return speak(word,.8);
          answered = true;
          const correct = word === target;
          if (correct) score++;
          const cue = cues[pairs[i][0]] || "Alternate between " + options.join(" and ") + ".";
          if (!correct) missed.push({id:"ear-"+target,phrase:target,focus:"Sound contrast",tip:cue,syllables:options});
          buttons.forEach((btn,n) => btn.classList.toggle("correct",options[n] === target));
          feedback.textContent = (correct ? "Correct! " : "You heard “" + target + "”. ") + "Tap either word to compare.";
          note(cue);
          action(i===4 ? "See results" : "Next word →", () => round(i+1),"action-btn primary full-width");
        },"ear-choice",grid));
        play(1);
      }
      round(0);
    }
    $("earBtn").onclick = earTraining;

    const scripts = [
      ["At a café", [
        ["What can I get for you?", "Could I have a small coffee, please?", "Stress small and coffee."],
        ["Would you like that hot or iced?", "I’d like it iced, with a little milk.", "Pause after iced."],
        ["Anything else today?", "That’s all, thank you. How much is it?", "Let your pitch fall at the end of the question."]]],
      ["A job interview", [
        ["Tell me about your current role.", "I lead a small team that builds mobile apps.", "Emphasize lead, team and apps."],
        ["What are you proud of?", "We made our app twice as fast last year.", "Slow down on twice as fast."],
        ["What would you like to learn next?", "I’d love to learn more about product design.", "Link learn more smoothly."]]],
      ["A team meeting", [
        ["How is the project going?", "We finished the first round of testing.", "Keep first round clear."],
        ["Is anything holding you up?", "We’re waiting for feedback from the design team.", "Pause briefly after feedback."],
        ["When can we see the update?", "I’ll share a new version on Friday.", "Make Friday the strongest beat."]]]
    ];
    function roleMenu() {
      panel("Role-play");
      note("Listen to your partner, then record the suggested reply.");
      if (language === "en") {
        scripts.forEach(([title, turns],i) => action(title, () => launch(title,
          turns.map(([line,phrase,tip],n) => ({
            id:"scene-"+i+"-"+n, line, phrase, tip, focus:"Your reply", syllables:normalize(phrase)
          })))));
      } else if (api.starters) {
        const prompts = ["Greet someone you’ve just met.", "Say it’s nice to meet them.", "Ask them to repeat something.",
          "Ask where the nearest station is.", "Ask for water.", "Thank someone for their help."];
        ["Meeting someone", "Getting around"].forEach((title,i) => action(title, () => launch(title,
          api.starters.slice(i*3,i*3+3).map((phrase,n) => ({
            id:"intro-"+(i*3+n), phrase, line:prompts[i*3+n], cue:true, focus:"Your reply",
            tip:"Say the whole phrase slowly, then repeat it at conversation speed.", syllables:normalize(phrase)
          })))));
      }
      element("h3","AI conversation");
      note("Answer in your own words for three turns. Your conversation text goes to your selected AI provider.");
      if (!api.connected()) {
        action("Connect a model", () => {dialog.close(); $("aiSettingsBtn").click();});
        return;
      }
      const topic = element("input","","modal-input");
      topic.placeholder = "Choose a situation, e.g. hotel check-in";
      topic.maxLength = 120;
      topic.setAttribute("aria-label","Conversation situation");
      action("Start conversation", () => conversation(topic.value.trim() || "Checking into a hotel"), "action-btn primary full-width");
    }
    $("roleBtn").onclick = roleMenu;

    function conversation(topic) {
      panel("AI conversation");
      const id = generation;
      const transcript = [];
      const practice = [];
      const status = note("Starting…");
      status.setAttribute("role","status");
      const messages = element("div","","conversation");
      const controls = element("div");
      const alive = () => generation === id && dialog.open;
      async function next(answer) {
        stopVoice();
        controls.replaceChildren();
        const turn = practice.length + (answer ? 1 : 0);
        status.textContent = "Thinking…";
        const history = [...transcript];
        if (answer) history.push({speaker:"learner", text:answer});
        try {
          const reply = await api.ask("You are a role-play partner speaking " + locale +
            ". Situation: " + JSON.stringify(topic) + ". Conversation so far: " + JSON.stringify(history) +
            ". Respond naturally to the last answer. " + (turn === 3 ? "Conclude the conversation." : "Ask one short question in character.") +
            " Return only a JSON object with string fields line (your line in the target language), tip (one brief English note on wording, never claim to hear audio), and example (a natural improved version of the learner’s last answer in the target language, or empty on the first turn).");
          if (!alive()) return;
          const data = JSON.parse(reply.replace(/^```(?:json)?\s*|\s*```$/gi,""));
          if (typeof data.line !== "string" || !data.line.trim()) throw new Error();
          if (answer) {
            transcript.push({speaker:"learner",text:answer});
            element("p",answer,"my-turn",messages).dir = "auto";
            const phrase = typeof data.example === "string" && data.example.trim() || answer;
            const tip = typeof data.tip === "string" ? data.tip : "Repeat this reply at a relaxed pace.";
            practice.push({id:"chat-"+Date.now(),phrase,tip,focus:"Conversation",syllables:normalize(phrase)});
            element("small",tip,"",messages);
            action("▶ " + phrase, () => speak(phrase,.85), "chat-example", messages);
          }
          transcript.push({speaker:"partner",text:data.line});
          action("▶ " + data.line, () => speak(data.line,1), "partner-turn", messages);
          messages.scrollTop = messages.scrollHeight;
          if (turn === 3) {
            status.textContent = "Conversation complete · 3 replies";
            action("Practice your replies", () => launch("Conversation",practice),"action-btn primary full-width",controls);
            action("Choose another situation",roleMenu,"studio-choice",controls);
            return;
          }
          status.textContent = "Your reply · " + (turn+1) + " of 3";
          const input = element("textarea","","modal-input",controls);
          input.rows = 2;
          input.dir = "auto";
          input.maxLength = 500;
          input.placeholder = "Your reply in " + api.name;
          input.setAttribute("aria-label","Your reply");
          const bar = element("div","","tool-row",controls);
          if (api.canDictate()) action("Dictate", () => {
            stopVoice();
            const mic = api.recognition();
            voiceInput = mic;
            status.textContent = "Listening…";
            mic.onresult = e => {
              if (voiceInput === mic) input.value = e.results[0][0].transcript;
            };
            mic.onend = () => {
              if (voiceInput === mic) status.textContent = "Check your reply before sending.";
            };
            mic.onerror = () => { if (voiceInput === mic) status.textContent = "Couldn’t hear you. Type your reply."; };
            try { mic.start(); } catch { status.textContent = "Type your reply instead."; }
          },"chip-btn",bar);
          action("Send →", () => input.value.trim() ? next(input.value.trim()) : input.focus(), "action-btn primary",bar);
        } catch {
          if (!alive()) return;
          status.textContent = "Couldn’t get a reply. Check your model or retry.";
          action("Retry",() => next(answer),"studio-choice",controls);
          action("Back to role-play",roleMenu,"studio-choice",controls);
        }
      }
      next();
    }

    // The camera stream is preview-only. It never enters the recording pipeline.
    let camera, cameraRequest = 0;
    function stopMirror() {
      cameraRequest++;
      camera?.getTracks().forEach(track => track.stop());
      camera = null;
      $("mirrorVideo").srcObject = null;
      $("mirrorBox").classList.add("hidden");
      $("mirrorBtn").textContent = "Open mirror";
      $("mirrorBtn").setAttribute("aria-expanded","false");
    }
    $("mirrorBtn").onclick = async () => {
      if (!$("mirrorBox").classList.contains("hidden")) return stopMirror();
      const request = ++cameraRequest;
      $("mirrorBtn").textContent = "Close mirror";
      $("mirrorBtn").setAttribute("aria-expanded","true");
      $("mirrorBox").classList.remove("hidden");
      $("mirrorVideo").hidden = true;
      $("mirrorNote").textContent = "Waiting for camera access…";
      try {
        const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:"user"},audio:false});
        if (request !== cameraRequest) return stream.getTracks().forEach(t => t.stop());
        camera = stream;
        $("mirrorVideo").srcObject = stream;
        $("mirrorVideo").hidden = false;
        $("mirrorBox").scrollIntoView({block:"nearest"});
        $("mirrorNote").textContent = "Watch your lips and jaw as you repeat. Video stays on this device and is never recorded.";
      } catch {
        if (request === cameraRequest) $("mirrorNote").textContent = "Camera unavailable. You can still practice with audio.";
      }
    };

    let first, latest, takes = 0;
    function clearTakes() {
      stopMirror();
      if (first) URL.revokeObjectURL(first);
      if (latest && latest !== first) URL.revokeObjectURL(latest);
      first = latest = null;
      takes = 0;
      $("compareRow").classList.add("hidden");
    }
    function take(blob) {
      stopMirror();
      if (!blob?.size) return;
      if (latest && latest !== first) URL.revokeObjectURL(latest);
      latest = URL.createObjectURL(blob);
      first ||= latest;
      takes++;
      $("playFirst").classList.toggle("hidden",takes < 2);
      $("playUserAudioBtn").textContent = takes > 1 ? "▶ Latest" : "▶ My voice";
      $("compareNote").textContent = takes > 1 ? "Take " + takes + " · Compare your first and latest recordings." :
        "Record again to compare both takes before leaving this phrase.";
      $("compareRow").classList.remove("hidden");
    }
    $("playFirst").onclick = () => api.play(first);
    $("playUserAudioBtn").onclick = () => api.play(latest);
    $("playModel").onclick = () => speak(api.lesson().phrase,1);
    $("playPartner").onclick = () => speak(api.lesson().line,1);
    function saveLabel() {
      const exists = current().customLessons.some(row => row.phrase === api.lesson().phrase);
      $("savePhrase").textContent = exists ? "✓ In My List" : "＋ Save phrase";
      $("savePhrase").disabled = exists;
    }
    $("savePhrase").onclick = () => {
      const {id, phrase, tip} = api.lesson();
      current().customLessons.unshift({id:id.startsWith("quick-") ? id : "custom-"+Date.now(),phrase,tip});
      save();
      saveLabel();
    };
    function lessonUI(lesson, index, count) {
      clearTakes();
      saveLabel();
      $("partner").classList.toggle("hidden", !lesson.line);
      $("partnerLine").textContent = lesson.line || "";
      $("partnerName").textContent = lesson.cue ? "Situation" : "Your partner";
      $("playPartner").hidden = !!lesson.cue;
      $("lessonMeter").max = count;
      $("lessonMeter").value = index+1;
      $("nextLessonBtn").textContent = index === count-1 ? "Finish ✓" : "Next phrase →";
      $("prevLessonBtn").disabled = index === 0;
    }
    window.addEventListener("pagehide", stopMirror);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { stopMirror(); stopVoice(); }
    });
    return {dashboard,progress,lessonUI,clearTakes,take,stopMirror,due};
  }
  return {mount,logAttempt,migrate,align,practiceEndpoint};
})();
if (typeof module !== "undefined") module.exports = PracticeStudio;
