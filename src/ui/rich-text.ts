const ALLOWED_TAG = /<(\/?)(b|code)>/iy;

export function appendRichText(parent: Node, text: string, document: Document): void {
  const stack: Array<{ tag: string; node: Node }> = [{ tag: "", node: parent }];
  let buffer = "";
  const flush = (): void => {
    if (!buffer) return;
    stack.at(-1)!.node.appendChild(document.createTextNode(buffer));
    buffer = "";
  };

  let index = 0;
  while (index < text.length) {
    if (text[index] === "<") {
      ALLOWED_TAG.lastIndex = index;
      const match = ALLOWED_TAG.exec(text);
      if (match) {
        const closing = match[1] === "/";
        const tag = match[2]!.toLowerCase();
        if (closing) {
          if (stack.length > 1 && stack.at(-1)!.tag === tag) {
            flush();
            stack.pop();
          } else {
            buffer += match[0];
          }
        } else {
          flush();
          const element = document.createElement(tag);
          stack.at(-1)!.node.appendChild(element);
          stack.push({ tag, node: element });
        }
        index = ALLOWED_TAG.lastIndex;
        continue;
      }
    }
    buffer += text[index];
    index += 1;
  }
  flush();
}
