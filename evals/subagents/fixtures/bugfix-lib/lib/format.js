'use strict';

// Prints a number without float noise: 0.1 + 0.2 shows as 0.3, 1e21 stays as it is.
function formatNumber(n) {
  if (!Number.isFinite(n)) return String(n);
  if (Math.abs(n) >= 1e21) return String(n);
  return String(Number(n.toPrecision(12)));
}

// Prints a syntax tree back as an expression, with the parentheses it needs.
function stringify(node) {
  switch (node.type) {
    case 'num': return formatNumber(node.value);
    case 'ident': return node.name;
    case 'unary': return `${node.op}${stringify(node.arg)}`;
    case 'postfix': return `${stringify(node.arg)}${node.op === 'bang' ? '!' : node.op}`;
    case 'binary': return `(${stringify(node.left)} ${node.op} ${stringify(node.right)})`;
    case 'call': return `${node.name}(${node.args.map(stringify).join(', ')})`;
    default: return '?';
  }
}

// One line of a session: "x = 5" for an assignment, "x * 3 = 15" for an expression.
function formatEntry(entry) {
  const value = formatNumber(entry.value);
  return entry.name ? `${entry.name} = ${value}` : `${entry.source} = ${value}`;
}

function formatSession(entries) {
  return entries.map(formatEntry).join('\n');
}

module.exports = { formatNumber, stringify, formatEntry, formatSession };
