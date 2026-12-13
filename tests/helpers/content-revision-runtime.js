const vm = require('node:vm');

const MAX_REVISION_STATEMENT_LENGTH = 512;

function extractContentRevisionAssignment(source) {
  const script = String(source);
  // The receiver first reads the previous marker to retire the old UI.
  // Execute only the actual assignment, never that earlier read.
  const markerIndex = script.search(/^\s*document\.documentElement\.dataset\.sciLlmContentRevision\s*=(?!=)/mu);
  if (markerIndex < 0) throw new Error('CONTENT_REVISION_ASSIGNMENT_MISSING');
  const statementStart = script.lastIndexOf('\n', markerIndex - 1) + 1;
  const statementEnd = script.indexOf(';', markerIndex);
  if (
    statementEnd < 0 ||
    statementEnd - statementStart + 1 > MAX_REVISION_STATEMENT_LENGTH
  ) {
    throw new Error('CONTENT_REVISION_ASSIGNMENT_INVALID');
  }
  return script.slice(statementStart, statementEnd + 1);
}

function executeContentRevisionAssignment(source) {
  const dataset = {};
  const document = { documentElement: { dataset } };
  vm.runInNewContext(
    extractContentRevisionAssignment(source),
    { document },
    {
      timeout: 100,
      contextCodeGeneration: { strings: false, wasm: false }
    }
  );
  return dataset.sciLlmContentRevision;
}

module.exports = { executeContentRevisionAssignment };
