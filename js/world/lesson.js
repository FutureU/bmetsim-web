// A learner working through one device lesson, ported from BmetSim/Core/LessonSession.swift (device steps:
// read, quiz, runTest, judge, findFault). The device's readings come from content/<kind>.json, exported from the app:
// every reading for every combination of faults a lesson can leave, so nothing is worked out twice.

export class DeviceState {
  constructor(device, key) {
    const [kind, list] = key.split("|");
    this.content = device;
    this.kind = kind;
    this.faults = list ? list.split(",").filter(Boolean) : [];
    this.replaced = [];
    this.results = {};
    this.verdicts = {};
  }

  /** Faults still there: a fault goes away once its part has been replaced. */
  get activeFaults() {
    return this.faults.filter((f) => !this.replaced.includes(this.content.faultParts[f]));
  }

  get state() {
    return this.content.states[`${this.kind}|${[...this.activeFaults].sort().join(",")}`];
  }

  get screen() { return this.state?.screen; }

  run(test) {
    const r = this.state?.results[test];
    if (r) this.results[test] = r;
  }

  replace(part) {
    if (!this.replaced.includes(part)) this.replaced.push(part);
    this.results = {};
    this.verdicts = {};
  }

  get parts() { return this.content.parts; }
}

export class LessonSession {
  constructor(lesson, device) {
    this.lesson = lesson;
    this.deviceContent = device;
    this.restart();
  }

  restart() {
    this.stepIndex = 0;
    this.quizChoice = null;
    this.faultGuess = null;
    this.hintsShown = 0;
    this.repairs = [];
    this.testLog = [];
    this.device = new DeviceState(this.deviceContent, this.lesson.steps[0]?.device ?? this.lesson.device);
  }

  get isFinished() { return this.stepIndex >= this.lesson.steps.length; }
  get step() { return this.lesson.steps[Math.min(this.stepIndex, this.lesson.steps.length - 1)]; }
  get progress() { return Math.min(this.stepIndex, this.lesson.steps.length) / Math.max(this.lesson.steps.length, 1); }

  runTest(test) {
    this.device.run(test);
    const r = this.device.results[test];
    if (r) this.testLog.push({ test, result: r });
  }

  judge(test, passed) {
    if (!this.device.results[test]) return;
    this.device.verdicts[test] = passed;
  }

  chooseAnswer(i) { this.quizChoice = i; }
  chooseFault(id) { this.faultGuess = id; }

  get isStepPassed() {
    const g = this.step.goal;
    switch (g.type) {
      case "read": return true;
      case "quiz": return this.quizChoice === g.correct;
      case "findFault": return this.faultGuess === g.part;
      case "runTest": return !!this.device.results[g.test];
      case "judge": {
        const r = this.device.results[g.test], v = this.device.verdicts[g.test];
        return !!r && v != null && v === r.passed;
      }
      default: return false;
    }
  }

  get hasWrongAnswer() {
    const g = this.step.goal;
    if (g.type === "quiz") return this.quizChoice != null && this.quizChoice !== g.correct;
    if (g.type === "findFault") return this.faultGuess != null && this.faultGuess !== g.part;
    if (g.type === "judge") {
      const r = this.device.results[g.test], v = this.device.verdicts[g.test];
      return !!r && v != null && v !== r.passed;
    }
    return false;
  }

  get visibleHints() { return this.step.hints.slice(0, this.hintsShown); }
  get hasMoreHints() { return this.hintsShown < this.step.hints.length; }
  showHint() { this.hintsShown = Math.min(this.hintsShown + 1, this.step.hints.length); }

  /** Moves on, but only once the step has passed. Finding the faulty part swaps in a new one. */
  next() {
    if (this.isFinished || !this.isStepPassed) return;
    const g = this.step.goal;
    if (g.type === "findFault") {
      this.device.replace(g.part);
      const label = this.device.parts.find((p) => p.id === g.part)?.label;
      if (label) this.repairs.push(label);
    }
    this.stepIndex += 1;
    this.quizChoice = null;
    this.faultGuess = null;
    this.hintsShown = 0;
    if (!this.isFinished && this.lesson.steps[this.stepIndex].device) {
      this.device = new DeviceState(this.deviceContent, this.lesson.steps[this.stepIndex].device);
    }
  }
}
