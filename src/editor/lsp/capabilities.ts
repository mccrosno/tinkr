// What Tinkr tells a server it can do (the client capabilities in `initialize`). A server only offers a feature the client says it can
// show, so this list is also the list of what the editor promises: add a feature here when the editor can display it, not before.

/** The semantic token kinds and modifiers the editor knows how to color (LSP's standard ones). The server answers in terms of these. */
export const SEMANTIC_TOKEN_TYPES = [
  'namespace', 'type', 'class', 'enum', 'interface', 'struct', 'typeParameter', 'parameter', 'variable', 'property', 'enumMember', 'event',
  'function', 'method', 'macro', 'keyword', 'modifier', 'comment', 'string', 'number', 'regexp', 'operator', 'decorator',
] as const
export const SEMANTIC_TOKEN_MODIFIERS = [
  'declaration', 'definition', 'readonly', 'static', 'deprecated', 'abstract', 'async', 'modification', 'documentation', 'defaultLibrary',
] as const

export function clientCapabilities() {
  return {
    general: { positionEncodings: ['utf-16'] },
    window: { showMessage: { messageActionItem: { additionalPropertiesSupport: false } }, workDoneProgress: true },
    workspace: {
      configuration: true,
      workspaceFolders: true,
      applyEdit: true,
      workspaceEdit: { documentChanges: true },
      didChangeWatchedFiles: { dynamicRegistration: false },
      semanticTokens: { refreshSupport: true },
    },
    textDocument: {
      synchronization: { dynamicRegistration: false, didSave: true, willSave: false, willSaveWaitUntil: false },
      completion: {
        contextSupport: true,
        completionItem: { snippetSupport: false, documentationFormat: ['markdown', 'plaintext'], deprecatedSupport: true, insertReplaceSupport: false, resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] } },
        completionItemKind: { valueSet: Array.from({ length: 25 }, (_, i) => i + 1) },
      },
      hover: { contentFormat: ['markdown', 'plaintext'] },
      signatureHelp: { contextSupport: true, signatureInformation: { documentationFormat: ['markdown', 'plaintext'], parameterInformation: { labelOffsetSupport: true } } },
      definition: { linkSupport: true },
      typeDefinition: { linkSupport: true },
      references: {},
      documentHighlight: {},
      rename: { prepareSupport: true },
      formatting: {},
      publishDiagnostics: { relatedInformation: true, versionSupport: true, tagSupport: { valueSet: [1, 2] }, codeDescriptionSupport: true },
      semanticTokens: {
        requests: { full: { delta: false }, range: true },
        tokenTypes: [...SEMANTIC_TOKEN_TYPES],
        tokenModifiers: [...SEMANTIC_TOKEN_MODIFIERS],
        formats: ['relative'],
        overlappingTokenSupport: false,
        multilineTokenSupport: false,
      },
    },
  }
}
