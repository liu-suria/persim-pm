// Read literals without executing customer-authored JavaScript. Concatenation and other
// expressions remain explicitly unverified, including a literal prefix followed by a variable.
export function inspectScriptRequests(text: string, visit: (url: string) => void, dynamic: () => void) {
  const tokens = (text.match(/\/\*[\s\S]*?\*\/|\/\/[^\n\r]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|[\w$]+|[^\s]/g) ?? [])
    .filter(t => !t.startsWith('//') && !t.startsWith('/*'));
  function argument(i: number) {
    const token = tokens[i] ?? '';
    if (!/^["'`]/.test(token) || ![',',')'].includes(tokens[i+1]) ||
        (token.startsWith('`') && token.includes('${'))) return dynamic();
    const body = token.slice(1,-1);
    if (/\\(?![/'"`\\]|x[\da-f]{2}|u[\da-f]{4})/i.test(body)) return dynamic();
    visit(body.replace(/\\(?:x([\da-f]{2})|u([\da-f]{4})|(.))/gi, (_m,x,u,c) =>
      c ?? String.fromCharCode(parseInt(x ?? u,16))));
  }
  for (let i=0; i<tokens.length; i++) {
    if ((tokens[i] === 'import' || (tokens[i] === 'URL' && tokens[i-1] === 'new')) && tokens[i+1] === '(') {
      // imports and new URL use module-relative resolution in the resource walker.
      const value = tokens[i+2] ?? '';
      if (!/^["'`]/.test(value) || value.includes('${') || ![',',')'].includes(tokens[i+3])) dynamic();
    } else if (tokens[i] === 'fetch') {
      if (tokens[i+1] === '(') argument(i+2);
      else dynamic();
    } else if (tokens[i] === 'open' && tokens[i-1] === '.' && tokens[i+1] !== '(' && text.includes('XMLHttpRequest')) {
      dynamic();
    } else if (tokens[i] === 'open' && tokens[i-1] === '.' && tokens[i+1] === '(') {
      if (['window','document','globalThis','self'].includes(tokens[i-2])) continue;
      if (!text.includes('XMLHttpRequest') && !/^["'`](GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)["'`]$/i.test(tokens[i+2] ?? '')) continue;
      let depth=0, j=i+2;
      for (; j<tokens.length; j++) {
        if (tokens[j] === ',' && depth===0) break;
        if (['(', '[', '{'].includes(tokens[j])) depth++;
        if ([')', ']', '}'].includes(tokens[j]) && --depth<0) break;
      }
      if (tokens[j] === ',') argument(j+1);
      else if (text.includes('XMLHttpRequest')) dynamic();
    }
  }
}
