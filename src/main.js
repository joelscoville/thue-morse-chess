import './style.css';
import { checkFontWeights } from './fonts.js';
import { defineRoutes } from './router.js';
import home from './screens/home.js';
import learn from './screens/learn.js';
import setup from './screens/setup.js';
import play from './screens/play.js';
import games from './screens/games.js';
import review from './screens/review.js';

// No pinch zoom: it only gets the app stuck half zoomed. Safari ignores
// user-scalable=no in the viewport tag, so stop the gesture itself.
for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

defineRoutes({ '': home, learn, new: setup, play, games, review }, document.getElementById('app'));
checkFontWeights();
