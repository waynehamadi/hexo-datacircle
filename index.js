'use strict';

// Hexo runs this file with its own hexo in scope, as it runs each plugin it loads.
/* global hexo */

const register = require('./lib/register');

if (typeof hexo !== 'undefined') register(hexo);

module.exports = register;
