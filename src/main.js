import './style.css';
import { checkFontWeights } from './fonts.js';
import { defineRoutes } from './router.js';
import home from './screens/home.js';
import learn from './screens/learn.js';
import setup from './screens/setup.js';
import play from './screens/play.js';
import games from './screens/games.js';
import review from './screens/review.js';

defineRoutes({ '': home, learn, new: setup, play, games, review }, document.getElementById('app'));
checkFontWeights();
