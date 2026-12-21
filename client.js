window.__ModuleLoader__.load({
  id: 'dsh-chat-sounds',
  factory(require) {
    const React = require('react');
    const { useCallback, useEffect, useRef, useState } = React;

    const RUSSIAN = typeof navigator !== 'undefined'
      && String(navigator.language ?? '').toLowerCase().startsWith('ru');
    const text = (ru, en) => (RUSSIAN ? ru : en);

    const SETTINGS_KEY = 'dsh-chat-sounds:settings';
    /** Settings saved by the pre-release local build keep working after the rename. */
    const LEGACY_SETTINGS_KEY = '@local/chat-sounds:settings';
    const PENDING_TTL_MS = 300000;
    const FALLBACK_GRACE_MS = 5000;

    /** Every notification the plugin can play. */
    const SCENARIOS = ['attention', 'complete', 'error', 'started', 'stopped'];
    /** Selectable timbres for each scenario. */
    const VARIANTS = ['classic', 'bell', 'pop', 'soft', 'none'];

    const SCENARIO_LABELS = {
      attention: text('Нужен ответ', 'Needs your answer'),
      complete: text('Задача завершена', 'Task finished'),
      error: text('Ошибка', 'Error'),
      started: text('Чат начал работу', 'Chat started working'),
      stopped: text('Ход остановлен', 'Turn stopped'),
    };

    const VARIANT_LABELS = {
      classic: text('Классика', 'Classic'),
      bell: text('Колокольчик', 'Bell'),
      pop: text('Щелчок', 'Pop'),
      soft: text('Мягкий', 'Soft'),
      none: text('Без звука', 'Silent'),
    };

    const DEFAULT_SETTINGS = {
      muted: false,
      volume: 70,
      choices: { attention: 'classic', complete: 'classic', error: 'classic', started: 'pop', stopped: 'soft' },
    };

    /** Note patterns: [frequency, delay, duration] per scenario. */
    const BASE = {
      attention: [[880, 0, 0.36], [1174.66, 0.12, 0.5]],
      complete: [[523.25, 0, 0.42], [659.25, 0.1, 0.44], [783.99, 0.2, 0.56]],
      error: [[311.13, 0, 0.24], [233.08, 0.16, 0.34]],
      started: [[659.25, 0, 0.13], [987.77, 0.07, 0.17]],
      stopped: [[440, 0, 0.18], [329.63, 0.1, 0.3]],
    };

    /** Timbre settings: waveform, gain scale, duration scale, overtone ratio. */
    const TIMBRE = {
      classic: { type: 'triangle', gain: 0.09, length: 1, overtone: 2 },
      bell: { type: 'sine', gain: 0.085, length: 1.7, overtone: 2.76 },
      pop: { type: 'sine', gain: 0.13, length: 0.45, overtone: 3 },
      soft: { type: 'sine', gain: 0.055, length: 1.35, overtone: 2 },
    };

    let settings = loadSettings();
    const settingsListeners = new Set();

    function loadSettings() {
      try {
        const raw = typeof localStorage === 'undefined'
          ? null
          : (localStorage.getItem(SETTINGS_KEY) ?? localStorage.getItem(LEGACY_SETTINGS_KEY));
        if (raw === null) return { ...DEFAULT_SETTINGS, choices: { ...DEFAULT_SETTINGS.choices } };
        const parsed = JSON.parse(raw);
        const choices = { ...DEFAULT_SETTINGS.choices };
        for (const scenario of SCENARIOS) {
          const picked = parsed?.choices?.[scenario];
          if (VARIANTS.includes(picked)) choices[scenario] = picked;
        }
        const volume = typeof parsed?.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 100
          ? Math.round(parsed.volume)
          : DEFAULT_SETTINGS.volume;
        return { muted: parsed?.muted === true, volume, choices };
      } catch {
        return { ...DEFAULT_SETTINGS, choices: { ...DEFAULT_SETTINGS.choices } };
      }
    }

    function saveSettings(next) {
      settings = next;
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {}
      for (const listener of settingsListeners) listener();
    }

    function patchSettings(patch) {
      const next = { ...settings, ...patch };
      if (patch.choices !== undefined) next.choices = { ...settings.choices, ...patch.choices };
      saveSettings(next);
    }

    /** Note list for one scenario and timbre. */
    function notesFor(scenario, variant) {
      const timbre = TIMBRE[variant];
      const base = BASE[scenario];
      if (timbre === undefined || base === undefined) return [];
      const notes = [];
      for (const [frequency, delay, duration] of base) {
        notes.push([frequency, delay, duration * timbre.length, timbre.type, timbre.gain]);
        notes.push([frequency * timbre.overtone, delay, duration * timbre.length * 0.7, 'sine', timbre.gain * 0.18]);
      }
      return notes;
    }

    /**
     * State that must survive a client hot-reload. The shell reloads this
     * module in place, and a freshly constructed AudioContext starts
     * suspended until the next user gesture; reusing the running one keeps
     * notifications audible across such reloads.
     */
    const RUNTIME_KEY = '__dshChatSoundsRuntime';
    const runtime = (() => {
      if (typeof window === 'undefined') {
        return { engine: undefined, pendingSound: undefined, closeTimer: undefined, owner: undefined, log: [] };
      }
      let value = window[RUNTIME_KEY];
      if (value === undefined) {
        value = { engine: undefined, pendingSound: undefined, closeTimer: undefined, owner: undefined, log: [] };
        window[RUNTIME_KEY] = value;
      }
      return value;
    })();
    /** Identity of this module instance, for deciding who may close the shared audio graph. */
    const INSTANCE = {};

    /** Keep the most recent notification decisions for troubleshooting. */
    function record(entry) {
      runtime.log.push({ t: Date.now(), ...entry });
      if (runtime.log.length > 80) runtime.log.splice(0, runtime.log.length - 80);
    }

    function createEngine() {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      const audio = new Ctor();
      const master = audio.createGain();
      master.gain.value = (settings.volume / 100) * 0.8;
      const muffler = audio.createBiquadFilter();
      muffler.type = 'lowpass';
      muffler.frequency.value = 5600;
      master.connect(muffler);
      muffler.connect(audio.destination);
      return { audio, master };
    }

    function applyVolume() {
      const current = runtime.engine;
      if (!current) return;
      try {
        current.master.gain.value = (settings.volume / 100) * 0.8;
      } catch {}
    }

    function flushPending() {
      const queued = runtime.pendingSound;
      if (queued === undefined) return;
      runtime.pendingSound = undefined;
      if (Date.now() - queued.at > PENDING_TTL_MS) return;
      schedule(queued.scenario, queued.variant);
    }

    function ensure() {
      if (typeof window === 'undefined') return null;
      if (!runtime.engine) {
        try {
          runtime.engine = createEngine();
        } catch {
          runtime.engine = null;
        }
      }
      const current = runtime.engine;
      if (!current) return null;
      if (current.audio.state === 'running') {
        flushPending();
        return current;
      }
      if (current.audio.state === 'closed') {
        runtime.engine = undefined;
        return null;
      }
      const resumed = current.audio.resume();
      if (resumed && typeof resumed.then === 'function') {
        resumed.then(() => {
          if (runtime.engine && runtime.engine.audio.state === 'running') flushPending();
        }).catch(() => {});
      }
      return current;
    }

    function note(current, frequency, delay, duration, type, peak) {
      const at = current.audio.currentTime + 0.02 + delay;
      const oscillator = current.audio.createOscillator();
      const gain = current.audio.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      oscillator.connect(gain);
      gain.connect(current.master);
      oscillator.start(at);
      oscillator.stop(at + duration + 0.03);
    }

    function schedule(scenario, variant) {
      const current = runtime.engine;
      if (!current || current.audio.state !== 'running') return;
      for (const entry of notesFor(scenario, variant)) note(current, ...entry);
    }

    /** Play one scenario through the user's selected timbre. */
    function play(scenario) {
      const variant = settings.choices[scenario];
      if (settings.muted || variant === undefined || variant === 'none') return;
      const current = ensure();
      if (!current || current.audio.state !== 'running') {
        runtime.pendingSound = { scenario, variant, at: Date.now() };
        record({ scenario, source: 'play', result: 'queued', audio: current?.audio.state ?? 'none' });
        return;
      }
      record({ scenario, source: 'play', result: 'scheduled', audio: current.audio.state });
      schedule(scenario, variant);
    }

    /**
     * Called when a new module instance takes over. Cancels a pending close
     * from the previous instance and re-applies the volume to the shared graph.
     */
    function claim() {
      runtime.owner = INSTANCE;
      if (runtime.closeTimer !== undefined) {
        clearTimeout(runtime.closeTimer);
        runtime.closeTimer = undefined;
      }
      applyVolume();
    }

    function dispose() {
      // A newer module instance already took over; it owns the graph now.
      if (runtime.owner !== INSTANCE) return;
      runtime.pendingSound = undefined;
      const current = runtime.engine;
      if (!current) return;
      if (runtime.closeTimer !== undefined) clearTimeout(runtime.closeTimer);
      // A hot-reload installs the next instance within a moment and claims the
      // running context. Only a real unload lets it close.
      runtime.closeTimer = setTimeout(() => {
        runtime.closeTimer = undefined;
        if (runtime.owner !== INSTANCE || runtime.engine !== current) return;
        runtime.engine = undefined;
        try {
          const closed = current.audio.close();
          if (closed && typeof closed.catch === 'function') closed.catch(() => {});
        } catch {}
      }, 10000);
    }

    /** Last durable `turn/end` in one Session's loaded event window. */
    function readLastTurnEnd(binding) {
      const window = binding.eventSource.getSnapshot();
      const entries = window?.entries ?? [];
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        if (entry.type === 'event' && entry.event.type === 'turn/end') return entry.event;
      }
      return null;
    }

    function scenarioForKind(kind) {
      switch (kind) {
        case 'completed': return 'complete';
        case 'error':
        case 'max-tokens': return 'error';
        case 'aborted': return 'stopped';
        default: return undefined;
      }
    }

    function turnEndScenario(end) {
      return end ? scenarioForKind(end.data.reason.kind) : undefined;
    }

    /*
     * One sound per real event, whichever watcher noticed it first. Several
     * independent watchers report the same turn end (durable log, chat
     * timeline, status table); they all meet here and only the first one
     * within the window plays.
     */
    const DEDUPE_WINDOW = { end: 1500, attention: 900, started: 900 };
    const lastNotice = new Map();

    function announce(sessionId, scenario, source) {
      if (scenario === undefined) return false;
      const group = scenario === 'complete' || scenario === 'error' || scenario === 'stopped' ? 'end' : scenario;
      const key = `${String(sessionId)}|${group}`;
      const now = Date.now();
      const last = lastNotice.get(key) ?? 0;
      if (now - last < DEDUPE_WINDOW[group]) {
        record({ session: String(sessionId), scenario, source, result: 'duplicate' });
        return false;
      }
      lastNotice.set(key, now);
      record({ session: String(sessionId), scenario, source, result: 'announce' });
      play(scenario);
      return true;
    }

    /** Global notification bridge: log-authoritative turn ends plus status fallbacks. */
    function installSounds(ctx) {
      const sessions = ctx.sessions;
      const status = ctx.uiSession.sessionStatus;
      const bindings = new Map();
      const previous = new Map();
      const logNoticeAt = new Map();

      const watchBinding = (id) => {
        const binding = sessions.binding(id);
        const entry = bindings.get(id);
        if (entry !== undefined && entry.binding === binding) return;
        entry?.unsubscribe();
        bindings.delete(id);
        if (!binding) return;
        const subscribedAt = Date.now();
        let seen = readLastTurnEnd(binding);
        const listener = () => {
          const next = readLastTurnEnd(binding);
          if (next === seen) return;
          seen = next;
          if (!next) return;
          if (typeof next.time === 'number' && next.time < subscribedAt - 500) return;
          logNoticeAt.set(id, Date.now());
          announce(id, turnEndScenario(next), 'log');
        };
        const unsubscribe = binding.eventSource.subscribe(listener);
        bindings.set(id, { binding, unsubscribe });
      };

      const publish = () => {
        const snapshot = status.getSnapshot();
        for (const [id, current] of snapshot) {
          watchBinding(id);
          const pendingKey = current.pendingInteraction?.key ?? null;
          const prev = previous.get(id);
          if (prev === undefined) {
            previous.set(id, {
              pendingKey,
              running: current.running,
              idleAt: 0,
              played: false,
            });
            continue;
          }
          if (pendingKey !== null && pendingKey !== prev.pendingKey) announce(id, 'attention', 'status');
          let idleAt = prev.idleAt;
          if (prev.running !== true && current.running === true) announce(id, 'started', 'status');
          if (prev.running === true && current.running === false) idleAt = Date.now();
          let played = prev.played;
          if (!current.completionUnread) played = false;
          if (current.completionUnread && !played) {
            const recent = idleAt !== 0 && Date.now() - idleAt < 10000;
            const logged = logNoticeAt.get(id) ?? 0;
            const alreadyLogged = logged !== 0 && logged >= idleAt - FALLBACK_GRACE_MS;
            if (recent && !alreadyLogged) {
              announce(id, current.completionFailed ? 'error' : 'complete', 'status');
            }
            played = true;
          }
          previous.set(id, { pendingKey, running: current.running, idleAt, played });
        }
        for (const id of previous.keys()) if (!snapshot.has(id)) previous.delete(id);
        for (const id of logNoticeAt.keys()) if (!snapshot.has(id)) logNoticeAt.delete(id);
      };

      const disposeStatus = status.subscribe(publish);
      publish();
      // A Session can acquire a live binding (its view was opened) without any
      // status change, and a binding can be replaced the same way. Reconcile
      // periodically so a newly attached log is watched before its turn ends.
      const reconcileTimer = setInterval(() => {
        for (const id of status.getSnapshot().keys()) watchBinding(id);
      }, 1500);
      return () => {
        clearInterval(reconcileTimer);
        disposeStatus();
        for (const entry of bindings.values()) entry.unsubscribe();
        bindings.clear();
      };
    }

    /**
     * React-driven watcher for the Session shown in the conversation. The
     * imperative bridge above covers every Session; this one is a second,
     * independent path through the standard slot hooks, so a missed store
     * notification cannot swallow the notification for the chat in front of
     * the user. Both paths meet in announce().
     */
    function SoundBridge(props) {
      const { sessionId, useSession, useSessionStatus, useConversation } = props;
      const pending = useSessionStatus(statuses => statuses.get(sessionId)?.pendingInteraction);
      const running = useSession(state => state.running);
      const endInfo = useConversation((snapshot) => {
        const chat = snapshot.views.get('chat');
        const timeline = chat?.timeline;
        if (!timeline || timeline.turnOrder.length === 0) return '';
        const turn = timeline.turns.get(timeline.turnOrder[timeline.turnOrder.length - 1]);
        const end = turn?.end;
        return end === undefined ? '' : `${String(end.seq)}:${end.data.reason.kind}:${String(end.time)}`;
      });
      const state = useRef({
        mounted: false,
        pendingKey: null,
        running: null,
        endInfo: '',
        mountedAt: Date.now(),
      });

      useEffect(() => {
        const current = state.current;
        const pendingKey = pending?.key ?? null;
        if (!current.mounted) {
          current.mounted = true;
          current.pendingKey = pendingKey;
          current.running = running;
          current.endInfo = endInfo;
          return;
        }
        if (pendingKey !== null && pendingKey !== current.pendingKey) announce(sessionId, 'attention', 'bridge');
        current.pendingKey = pendingKey;
        if (current.running === false && running === true) announce(sessionId, 'started', 'bridge');
        current.running = running;
        if (endInfo !== current.endInfo) {
          current.endInfo = endInfo;
          if (endInfo !== '') {
            const [, kind, time] = endInfo.split(':');
            if (Number(time) >= current.mountedAt - 500) announce(sessionId, scenarioForKind(kind), 'bridge');
          }
        }
      }, [sessionId, pending?.key, running, endInfo]);

      return null;
    }

    /* ------------------------------------------------------------------ */
    /* Shared styling                                                      */
    /* ------------------------------------------------------------------ */

    const STYLE_ID = 'dsh-chat-sounds-style';
    const STYLE = `
@keyframes dshChatSoundsHalo {
  0%   { transform: scale(0.55); opacity: 0.9; }
  70%  { transform: scale(1.5);  opacity: 0; }
  100% { transform: scale(1.5);  opacity: 0; }
}
@keyframes dshChatSoundsSpin { to { transform: rotate(360deg); } }
@keyframes dshChatSoundsFade { 0%, 100% { opacity: 0.45; } 50% { opacity: 1; } }
@keyframes dshChatSoundsRowPulse {
  0%, 100% { box-shadow: inset 2px 0 0 var(--dsw-alias-state-warn-primary); }
  50%      { box-shadow: inset 3px 0 0 var(--dsw-alias-state-warn-primary); }
}
@keyframes dshChatSoundsLamp {
  0%, 100% { transform: scale(1);   opacity: 0.85; }
  50%      { transform: scale(1.22); opacity: 1; }
}
.dsh-chat-sounds-mark { display: inline-flex; align-items: center; justify-content: center; }
.dsh-chat-sounds-halo { animation: dshChatSoundsHalo 1.5s ease-out infinite; transform-origin: center; }
.dsh-chat-sounds-spinner { animation: dshChatSoundsSpin 1.1s linear infinite; transform-origin: center; }
.dsh-chat-sounds-fade { animation: dshChatSoundsFade 1.8s ease-in-out infinite; }

/* Row-level highlight; the Session row carries a stable data-row-key. */
[data-row-key^="session:"]:has(.dsh-cs-mark-active) {
  box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary);
  background-image: linear-gradient(90deg, rgba(72, 128, 200, 0.10), transparent 70%);
}
[data-row-key^="session:"]:has(.dsh-cs-mark-attention) {
  box-shadow: inset 2px 0 0 var(--dsw-alias-state-warn-primary);
  background-image: linear-gradient(90deg, rgba(217, 143, 43, 0.14), transparent 70%);
  animation: dshChatSoundsRowPulse 1.8s ease-in-out infinite;
}
[data-row-key^="session:"]:has(.dsh-cs-mark-failed) {
  box-shadow: inset 2px 0 0 var(--dsw-alias-state-error-primary);
}

.dsh-cs-lamp { animation: dshChatSoundsLamp 1.6s ease-in-out infinite; }
.dsh-cs-range { accent-color: var(--dsw-alias-brand-primary); width: 100%; }
.dsh-cs-select {
  width: 100%;
  height: 26px;
  padding: 0 6px;
  font-size: 12px;
  border-radius: 6px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  outline: none;
}
.dsh-cs-btn {
  height: 24px;
  padding: 0 8px;
  font-size: 12px;
  border-radius: 6px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.dsh-cs-btn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
@media (prefers-reduced-motion: reduce) {
  .dsh-chat-sounds-halo,
  .dsh-chat-sounds-spinner,
  .dsh-chat-sounds-fade,
  .dsh-cs-lamp { animation: none; }
  [data-row-key^="session:"]:has(.dsh-cs-mark-attention) { animation: none; }
}
`;

    function installStyle() {
      if (typeof document === 'undefined') return () => {};
      if (document.getElementById(STYLE_ID) !== null) return () => {};
      const element = document.createElement('style');
      element.id = STYLE_ID;
      element.textContent = STYLE;
      document.head.appendChild(element);
      return () => { element.remove(); };
    }

    /* ------------------------------------------------------------------ */
    /* Session row marker                                                  */
    /* ------------------------------------------------------------------ */

    function SessionRowIndicator(props) {
      const { sessionId, useSessionStatus } = props;
      const status = useSessionStatus(statuses => statuses.get(sessionId));
      const pending = status?.pendingInteraction;
      const running = status?.running === true;
      const failed = status?.completionFailed === true && status?.completionUnread === true;

      const mode = pending !== undefined ? 'attention' : running ? 'active' : failed ? 'failed' : 'idle';
      if (mode === 'idle') return null;

      const label = mode === 'attention'
        ? text('Требуется ваш ответ', 'Waiting for your answer')
        : mode === 'active'
          ? text('Выполняется', 'Working')
          : text('Завершилось с ошибкой', 'Finished with an error');
      const color = mode === 'attention'
        ? 'var(--dsw-alias-state-warn-primary)'
        : mode === 'failed'
          ? 'var(--dsw-alias-state-error-primary)'
          : 'var(--dsw-alias-brand-primary)';

      let art;
      if (mode === 'active') {
        art = React.createElement('circle', {
          className: 'dsh-chat-sounds-spinner',
          cx: 7, cy: 7, r: 4.6, fill: 'none', stroke: color,
          strokeWidth: 1.6, strokeLinecap: 'round', strokeDasharray: '9 20',
        });
      } else if (mode === 'attention') {
        art = [
          React.createElement('circle', {
            key: 'halo', className: 'dsh-chat-sounds-halo',
            cx: 7, cy: 7, r: 4.4, fill: 'none', stroke: color, strokeWidth: 1.4,
          }),
          React.createElement('circle', { key: 'core', cx: 7, cy: 7, r: 2.6, fill: color }),
        ];
      } else {
        art = React.createElement('circle', {
          className: 'dsh-chat-sounds-fade',
          cx: 7, cy: 7, r: 3.4, fill: 'none', stroke: color, strokeWidth: 1.4,
        });
      }

      return React.createElement('span', {
        className: `dsh-chat-sounds-mark dsh-cs-mark-${mode}`,
        role: 'img',
        'aria-label': label,
        title: label,
        style: { width: 14, height: 14, marginInlineEnd: 2, flex: 'none' },
      }, React.createElement('svg', {
        width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': true,
        style: { display: 'block', overflow: 'visible' },
      }, art));
    }

    /* ------------------------------------------------------------------ */
    /* Collapsed-sidebar lamp                                              */
    /* ------------------------------------------------------------------ */

    /** Aggregate status across every known Session. */
    function aggregate(statuses) {
      let attention = 0;
      let running = 0;
      let failed = 0;
      let done = 0;
      if (statuses !== undefined) {
        for (const status of statuses.values()) {
          if (status?.pendingInteraction !== undefined) attention += 1;
          else if (status?.running === true) running += 1;
          else if (status?.completionFailed === true && status?.completionUnread === true) failed += 1;
          else if (status?.completionUnread === true) done += 1;
        }
      }
      return { attention, running, failed, done };
    }

    function lampFor(state) {
      if (state.attention > 0) {
        return {
          level: 'attention',
          color: 'var(--dsw-alias-state-warn-primary)',
          label: state.attention === 1
            ? text('1 чат ждёт вашего ответа', '1 chat is waiting for you')
            : text(`${state.attention} чатов ждут вашего ответа`, `${state.attention} chats are waiting for you`),
        };
      }
      if (state.failed > 0) {
        return {
          level: 'failed',
          color: 'var(--dsw-alias-state-error-primary)',
          label: state.failed === 1
            ? text('1 чат завершился с ошибкой', '1 chat finished with an error')
            : text(`${state.failed} чатов завершились с ошибкой`, `${state.failed} chats finished with an error`),
        };
      }
      if (state.running > 0) {
        return {
          level: 'running',
          color: 'var(--dsw-alias-brand-primary)',
          label: state.running === 1
            ? text('1 чат работает', '1 chat is working')
            : text(`${state.running} чатов работают`, `${state.running} chats are working`),
        };
      }
      if (state.done > 0) {
        return {
          level: 'done',
          color: 'var(--dsw-alias-state-success-primary)',
          label: state.done === 1
            ? text('1 чат завершён', '1 chat finished')
            : text(`${state.done} чатов завершены`, `${state.done} chats finished`),
        };
      }
      return undefined;
    }

    /**
     * Small status lamp pinned to the sidebar toggle, so the collapsed rail
     * still answers "does anything need me?". It reads the same status table as
     * the row markers and positions itself from the shell's own toggle button,
     * re-measuring on resize and when the column animates.
     */
    function SidebarLamp(props) {
      const { useSessionStatus } = props;
      const statuses = useSessionStatus(all => all);
      const state = aggregate(statuses);
      const lamp = lampFor(state);
      const [anchor, setAnchor] = useState(null);

      useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        let frame = 0;
        let observer;

        /** Width of the column that owns the toggle: the rail stays narrow. */
        const collapsedWidth = (button) => {
          let element = button.parentElement;
          for (let depth = 0; element !== null && depth < 8; depth += 1) {
            const width = element.getBoundingClientRect().width;
            if (width >= 32) return width;
            element = element.parentElement;
          }
          return 0;
        };

        const measure = () => {
          frame = 0;
          const button = document.querySelector('[data-sidebar-toggle]');
          if (button === null) {
            setAnchor(current => (current === null ? current : null));
            return;
          }
          const rect = button.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) return;
          // Only the collapsed rail needs this lamp; the expanded column shows
          // the per-row markers right beside each chat.
          if (collapsedWidth(button) >= 120) {
            setAnchor(current => (current === null ? current : null));
            return;
          }
          const next = {
            left: Math.round(rect.right - 7),
            top: Math.round(rect.top + 7),
          };
          setAnchor(current => (current !== null
            && current.left === next.left
            && current.top === next.top ? current : next));
        };
        const schedule = () => {
          if (frame !== 0) return;
          frame = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame(measure)
            : setTimeout(measure, 16);
        };

        measure();
        window.addEventListener('resize', schedule);
        if (typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(schedule);
          observer.observe(document.body);
        }
        // The column collapses by width, not by a window resize, so poll the
        // toggle's own geometry; one measuring read per tick is negligible.
        const interval = setInterval(schedule, 250);
        return () => {
          window.removeEventListener('resize', schedule);
          observer?.disconnect();
          clearInterval(interval);
          if (frame !== 0) {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
            else clearTimeout(frame);
          }
        };
      }, []);

      if (anchor === null || lamp === undefined) return null;

      return React.createElement('span', {
        role: 'status',
        'aria-label': lamp.label,
        title: lamp.label,
        style: {
          position: 'fixed',
          left: anchor.left,
          top: anchor.top,
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: lamp.color,
          boxShadow: `0 0 0 2px var(--dsw-alias-bg-layer-1)`,
          pointerEvents: 'none',
          zIndex: 60,
        },
        className: lamp.level === 'attention' || lamp.level === 'failed' ? 'dsh-cs-lamp' : undefined,
      });
    }

    /* ------------------------------------------------------------------ */
    /* Sound control: left click mutes, right click opens settings         */
    /* ------------------------------------------------------------------ */

    function useSettings() {
      const [value, setValue] = useState(settings);
      useEffect(() => {
        const listener = () => setValue({ ...settings, choices: { ...settings.choices } });
        settingsListeners.add(listener);
        return () => { settingsListeners.delete(listener); };
      }, []);
      return value;
    }

    function SettingsPanel(props) {
      const { onClose, anchor } = props;
      const value = useSettings();
      const panel = useRef(null);

      useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const onKey = (event) => { if (event.key === 'Escape') onClose(); };
        const onDown = (event) => {
          const target = event.target;
          if (panel.current !== null && target instanceof Node && panel.current.contains(target)) return;
          if (anchor.current !== null && target instanceof Node && anchor.current.contains(target)) return;
          onClose();
        };
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('mousedown', onDown, true);
        return () => {
          document.removeEventListener('keydown', onKey, true);
          document.removeEventListener('mousedown', onDown, true);
        };
      }, [anchor, onClose]);

      const row = (scenario) => React.createElement('div', {
        key: scenario,
        style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 },
      },
      React.createElement('span', {
        style: {
          flex: '1 1 auto',
          fontSize: 12,
          color: 'var(--dsw-alias-label-primary)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        },
      }, SCENARIO_LABELS[scenario]),
      React.createElement('button', {
        type: 'button',
        className: 'dsh-cs-btn',
        title: text('Прослушать', 'Preview'),
        'aria-label': text(`Прослушать звук: ${SCENARIO_LABELS[scenario]}`, `Preview sound: ${SCENARIO_LABELS[scenario]}`),
        onClick: () => {
          const variant = settings.choices[scenario];
          if (variant === undefined || variant === 'none') return;
          const current = ensure();
          if (current && current.audio.state === 'running') schedule(scenario, variant);
        },
      }, '\u25B6'),
      React.createElement('select', {
        className: 'dsh-cs-select',
        style: { width: 120, flex: 'none' },
        value: value.choices[scenario],
        'aria-label': SCENARIO_LABELS[scenario],
        onChange: event => { patchSettings({ choices: { [scenario]: event.target.value } }); },
      }, VARIANTS.map(variant => React.createElement('option', {
        key: variant,
        value: variant,
      }, VARIANT_LABELS[variant]))));

      return React.createElement('div', {
        ref: panel,
        role: 'dialog',
        'aria-label': text('Настройки звуков чата', 'Chat sounds settings'),
        style: {
          position: 'fixed',
          right: 16,
          bottom: 96,
          width: 300,
          padding: 14,
          borderRadius: 12,
          border: '0.5px solid var(--dsw-alias-border-l2)',
          background: 'var(--dsw-alias-bg-overlay)',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.28)',
          color: 'var(--dsw-alias-label-primary)',
          zIndex: 60,
          fontFamily: 'inherit',
        },
      },
      React.createElement('div', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
      },
      React.createElement('strong', { style: { fontSize: 13 } }, text('Звуки чата', 'Chat sounds')),
      React.createElement('button', {
        type: 'button',
        className: 'dsh-cs-btn',
        onClick: onClose,
        'aria-label': text('Закрыть', 'Close'),
      }, '\u2715')),

      React.createElement('label', {
        style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 12, cursor: 'pointer' },
      },
      React.createElement('input', {
        type: 'checkbox',
        checked: !value.muted,
        onChange: event => { patchSettings({ muted: !event.target.checked }); },
      }),
      text('Включить звуки', 'Enable sounds')),

      React.createElement('div', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, fontSize: 12 },
      },
      React.createElement('span', null, text('Громкость', 'Volume')),
      React.createElement('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, `${value.volume}%`)),
      React.createElement('input', {
        className: 'dsh-cs-range',
        type: 'range',
        min: 0,
        max: 100,
        step: 5,
        value: value.volume,
        'aria-label': text('Громкость', 'Volume'),
        onChange: event => { patchSettings({ volume: Number(event.target.value) }); },
        onMouseUp: () => { play('attention'); },
        style: { marginTop: 4 },
      }),

      React.createElement('div', {
        style: {
          marginTop: 14,
          paddingTop: 10,
          borderTop: '0.5px solid var(--dsw-alias-border-l1)',
          fontSize: 11,
          color: 'var(--dsw-alias-label-secondary)',
        },
      }, text('Звук для каждого события', 'Sound for each event')),

      SCENARIOS.map(row),

      React.createElement('div', {
        style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 },
      },
      React.createElement('button', {
        type: 'button',
        className: 'dsh-cs-btn',
        onClick: () => { saveSettings({ ...DEFAULT_SETTINGS, choices: { ...DEFAULT_SETTINGS.choices } }); },
      }, text('Сбросить', 'Reset'))));
    }

    function SoundControl(props) {
      const value = useSettings();
      const [open, setOpen] = useState(false);
      const [hovered, setHovered] = useState(false);
      const anchor = useRef(null);
      const useDocumentPortal = props.useDocumentPortal;
      const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : null;
      const close = useCallback(() => { setOpen(false); }, []);

      const label = value.muted
        ? text('Звуки чата выключены', 'Chat sounds are off')
        : text('Звуки чата включены', 'Chat sounds are on');

      const button = React.createElement('button', {
        ref: anchor,
        type: 'button',
        'aria-label': label,
        'aria-pressed': value.muted,
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        title: value.muted
          ? text('Включить звуки (правый клик — настройки)', 'Enable sounds (right click for settings)')
          : text('Выключить звуки (правый клик — настройки)', 'Mute sounds (right click for settings)'),
        onClick: () => {
          const next = !settings.muted;
          patchSettings({ muted: next });
          if (!next) play('attention');
        },
        onContextMenu: (event) => {
          event.preventDefault();
          setOpen(current => !current);
        },
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 28,
          height: 28,
          padding: 0,
          border: 'none',
          borderRadius: 8,
          background: hovered || open ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          color: value.muted ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-label-primary)',
          opacity: value.muted ? 0.65 : 1,
          cursor: 'pointer',
          transition: 'background 120ms ease, opacity 120ms ease',
        },
      }, React.createElement('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true,
      },
      React.createElement('path', {
        d: 'M3 6.1h2.1L8 3.5v9l-2.9-2.6H3a.9.9 0 0 1-.9-.9V7a.9.9 0 0 1 .9-.9Z',
        fill: 'currentColor',
      }),
      value.muted
        ? React.createElement('path', {
          d: 'm10.3 6.2 3.6 3.6m0-3.6-3.6 3.6',
          stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round',
        })
        : [
          React.createElement('path', {
            key: 'w1', d: 'M10.4 5.4a3.3 3.3 0 0 1 0 5.2',
            stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round',
          }),
          React.createElement('path', {
            key: 'w2', d: 'M11.8 3.8a5.3 5.3 0 0 1 0 8.4',
            stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round',
          }),
        ]));

      if (!open) return button;
      const panel = React.createElement(SettingsPanel, { onClose: close, anchor });
      return React.createElement(React.Fragment, null, button,
        Portal !== null ? React.createElement(Portal, null, panel) : panel);
    }

    if (typeof window !== 'undefined') {
      window.__dshChatSounds = {
        play,
        getSettings: () => ({ ...settings, choices: { ...settings.choices } }),
        setSettings: patchSettings,
        /** Recent notification decisions, for diagnosing a missed sound. */
        history: () => runtime.log.map(entry => ({ ...entry })),
        dump: () => runtime.log.map(entry => `${new Date(entry.t).toLocaleTimeString()} `
          + `${entry.result} ${entry.scenario ?? ''} via ${entry.source ?? ''} `
          + `session=${entry.session ?? '-'} audio=${entry.audio ?? '-'}`),
        preview: (scenario, variant) => {
          if (VARIANTS.includes(variant) && TIMBRE[variant] !== undefined) {
            const current = ensure();
            if (current && current.audio.state === 'running') schedule(scenario, variant);
          }
        },
      };
    }

    return {
      inject: ['slots', 'sessions', 'uiSession.sessionStatus'],
      apply(ctx) {
        // Reuse a running audio graph left by a hot-reloaded module instance.
        claim();
        ctx.effect(() => installStyle());
        ctx.effect(() => {
          const listener = () => applyVolume();
          settingsListeners.add(listener);
          return () => { settingsListeners.delete(listener); };
        });

        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right',
          id: 'chat-sounds-toggle',
          order: 50,
        }, SoundControl));

        ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing',
          id: 'chat-sounds-indicator',
          order: 5,
        }, SessionRowIndicator));

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'chat-sounds-lamp',
          order: 40,
        }, SidebarLamp));

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'chat-sounds-bridge',
          order: 21,
        }, SoundBridge));

        ctx.effect(() => {
          try {
            return installSounds(ctx);
          } catch (error) {
            console.error('[chat-sounds] notifications unavailable:', error);
            return () => {};
          }
        });

        ctx.effect(() => {
          if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
          const prime = () => { ensure(); };
          window.addEventListener('pointerdown', prime, { capture: true, passive: true });
          window.addEventListener('keydown', prime, { capture: true });
          window.addEventListener('focus', prime);
          document.addEventListener('visibilitychange', prime);
          ensure();
          return () => {
            window.removeEventListener('pointerdown', prime, { capture: true });
            window.removeEventListener('keydown', prime, { capture: true });
            window.removeEventListener('focus', prime);
            document.removeEventListener('visibilitychange', prime);
            dispose();
          };
        });
      },
    };
  },
});
