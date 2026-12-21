const test = require("node:test");
const assert = require("node:assert/strict");
const {align, logAttempt, migrate} = require("../studio.js");

const date = (n = 0) => new Date(Date.UTC(2026, 11, 20 + n)).toISOString().slice(0, 10);
const lesson = {id:"demo", phrase:"Hello", focus:"Greeting"};
const exact = (a,b) => a === b ? 1 : 0;

test("repeated words need separate spoken tokens", () => {
  const result = align(["go","go","now"],["go","now"],exact);
  assert.equal(result.score,67);
  assert.deepEqual(result.tokens.map(t => t.status),["ok","miss","ok"]);
});

test("aligns in order, allowing fillers and partial credit", () => {
  assert.equal(align(["red","blue"],["blue","red"],exact).score,50);
  assert.equal(align(["はい","いいえ"],["はい","ええと","いいえ"],exact).score,100);
  assert.equal(align(["rice"],["rise"],() => .75).tokens[0].status,"close");
  assert.equal(align(["word"],[],exact).score,0);
  assert.equal(align([],[],exact).score,0);
});

test("review advances after success and resets after a difficult phrase", () => {
  const state = {history:[]};
  let day = 0;
  const practiceDate = (offset = 0) => date(day + offset);
  for (const gap of [1,3,7,14,30,30]) {
    assert.equal(logAttempt(state,lesson,85,practiceDate),gap);
    assert.equal(state.review[0].due,practiceDate(gap));
    day += gap;
  }
  assert.equal(logAttempt(state,lesson,84,practiceDate),0);
  assert.equal(state.review.length,1);
  assert.equal(state.attempts,7);
  assert.equal(state.days[practiceDate()],1);
});

test("extra repetitions before the next review do not advance the interval", () => {
  const state = {history:[]};
  for (let i=0; i<6; i++) assert.equal(logAttempt(state,lesson,95,date),1);
  assert.equal(state.review[0].level,1);
  assert.equal(state.review[0].due,date(1));
  assert.equal(state.attempts,6);
});

test("migration uses the larger daily count and remains idempotent", () => {
  const state = {history:[{date:date()},{date:date(-1)}],lastPracticeDate:date(),dailyCount:30};
  migrate(state);
  migrate(state);
  assert.equal(state.attempts,31);
  logAttempt(state,lesson,70,date);
  assert.equal(state.attempts,32);
  assert.equal(state.days[date()],31);
});

test("recent review storage is bounded without capping attempt totals", () => {
  const state = {history:[]};
  for (let i=0; i<165; i++) logAttempt(state,{...lesson,id:String(i)},80,date);
  assert.equal(state.review.length,150);
  assert.equal(state.attempts,165);
});

test("practice stops on a complete interim phrase or a full final attempt", () => {
  const {practiceEndpoint} = require("../studio.js");
  const take = practiceEndpoint(["go","go","now"]);
  assert.equal(take.transcript(["go","now"],false),false);
  assert.equal(take.transcript(["go","go"],true),false);
  assert.equal(take.transcript(["go","go","no"],false),false);
  assert.equal(take.transcript(["um","go","go","now"],false),true);
  assert.equal(take.transcript(["go","go","no"],true),true);
  assert.equal(practiceEndpoint(["hello"]).transcript(["hello"],false),true);
});

test("pause detection ignores initial silence, a click and short breaks", () => {
  const {practiceEndpoint} = require("../studio.js");
  const take = practiceEndpoint(["hello"]);
  const quiet = [0,0], voice = [-0.06,0.05];
  assert.equal(take.audio(quiet,2000),false);
  take.audio(voice,2100);
  assert.equal(take.audio(quiet,3500),false);
  take.audio(voice,3600);
  take.audio(voice,3700);
  assert.equal(take.audio(quiet,4500),false);
  take.audio(voice,4600);
  assert.equal(take.audio(quiet,4900),false);
  assert.equal(take.audio(quiet,5800),true);
  assert.equal(practiceEndpoint(["next"]).audio(quiet,5900),false);
});
