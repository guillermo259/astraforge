import './style.css';
import { loadFromLocalStorage } from './core/SaveSystem.ts';
import { SoundEngine } from './audio/SoundEngine.ts';
import { showStartScreen } from './ui/StartScreen.ts';

const save = loadFromLocalStorage();
showStartScreen(document.getElementById('start-screen')!, save, async (resume, options) => {
  const audio = new SoundEngine();
  audio.unlock();
  const { startGame } = await import('./game.ts');
  startGame(resume ? save : null, audio, options);
});
