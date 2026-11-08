'use strict';
const { runAll } = require('./harness');

require('./tokenizer.test');
require('./parser.test');
require('./scope.test');
require('./evaluator.test');
require('./format.test');
require('./plugins.test');
require('./cache.test');
require('./cli.test');

runAll();
