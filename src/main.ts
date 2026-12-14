import { VesselGame } from './game';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (!canvas) {
  throw new Error('Missing #game-canvas element');
}

const game = new VesselGame(canvas);

const onResize = () => game.handleResize();
window.addEventListener('resize', onResize);

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
});

game.startLoop();
