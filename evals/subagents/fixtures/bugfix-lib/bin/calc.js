#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const { main } = require('../lib/cli');

const args = process.argv.slice(2);
const stdin = args[0] === 'repl' ? fs.readFileSync(0, 'utf8') : '';
const r = main(args, stdin);
if (r.stdout) console.log(r.stdout);
if (r.stderr) console.error(r.stderr);
process.exitCode = r.code;
