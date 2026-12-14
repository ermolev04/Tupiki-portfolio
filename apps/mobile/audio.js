import { Audio } from 'expo-av';

const music = {};
const effects = {};
let settings = { music: 0.35, sfx: 0.7 }, currentMusic = null, currentKey = null;
let saved = null, persist = null;
const listeners = new Set();
const notify = () => listeners.forEach(listener => listener({ ...settings, muted: saved !== null }));
const persistAll = () => {
  if (!persist) return;
  const values = { 'audio.music': String(settings.music), 'audio.sfx': String(settings.sfx) };
  if (saved) { values['audio.savedMusic'] = String(saved.music); values['audio.savedSfx'] = String(saved.sfx); }
  else { values['audio.savedMusic'] = ''; values['audio.savedSfx'] = ''; }
  for (const [key, value] of Object.entries(values)) persist.set(key, value).catch(() => {});
};
const unloadMusic = async () => { if (currentMusic) { await currentMusic.unloadAsync().catch(() => {}); currentMusic = null; } };
export const audio = {
  async initialize(storage) {
    persist = storage;
    const musicValue = await storage.get('audio.music'), sfxValue = await storage.get('audio.sfx');
    if (musicValue !== null && musicValue !== '') settings.music = Number(musicValue);
    if (sfxValue !== null && sfxValue !== '') settings.sfx = Number(sfxValue);
    const savedMusic = await storage.get('audio.savedMusic'), savedSfx = await storage.get('audio.savedSfx');
    if (savedMusic && savedSfx) saved = { music: Number(savedMusic), sfx: Number(savedSfx) };
    await Audio.setAudioModeAsync({ playsInSilentModeIOS: false, shouldDuckAndroid: true, staysActiveInBackground: false });
    await unloadMusic();
    notify();
  },
  subscribe(listener) { listeners.add(listener); listener({ ...settings, muted: saved !== null }); return () => listeners.delete(listener); },
  async setVolume(kind, value) {
    settings[kind] = Math.max(0, Math.min(1, value));
    if (kind === 'music') {
      if (settings.music > 0 && currentKey && !currentMusic) await audio.playMusic(currentKey);
      else if (settings.music <= 0) await unloadMusic();
      else if (currentMusic) await currentMusic.setVolumeAsync(settings.music);
    }
    persistAll();
    notify();
  },
  async setMuted(muted) {
    if (muted && saved === null) {
      saved = { ...settings };
      settings.music = 0; settings.sfx = 0;
      await unloadMusic();
    } else if (!muted && saved) {
      settings = { ...saved };
      saved = null;
      if (settings.music > 0 && currentKey) await audio.playMusic(currentKey);
    }
    persistAll();
    notify();
  },
  async playMusic(key) {
    currentKey = key;
    await unloadMusic();
    if (!music[key]) return;
    if (settings.music <= 0) return; // не создаём Sound: без воспроизведения нет аудиофокуса
    const sound = new Audio.Sound();
    await sound.loadAsync(music[key], { shouldPlay: true, isLooping: key !== 'victory', volume: settings.music });
    if (currentKey !== key) { await sound.unloadAsync(); return; }
    currentMusic = sound;
  },
  async stopMusic() {
    currentKey = null;
    await unloadMusic();
  },
  async effect(key) {
    if (!effects[key]) return;
    if (settings.sfx <= 0) return;
    const sound = new Audio.Sound();
    await sound.loadAsync(effects[key], { shouldPlay: true, volume: settings.sfx });
    sound.setOnPlaybackStatusUpdate(status => { if (status.didJustFinish) sound.unloadAsync().catch(() => {}); });
  },
};
