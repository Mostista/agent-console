// a CommonJS module
function parse(text) { return text.split(','); }
function format(items) { return items.join(','); }
module.exports = { parse, format, version: 2 };
