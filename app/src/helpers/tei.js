// Utility to extract Greek text from TEI XML with epigraphic formatting (Markdown/Unicode)
export function extractGreekTextFromTEI(xmlString, showLineNumbers = true) {
  function walk(node, lines, footnotes, context, lineNumbers) {
    if (node.nodeType === Node.TEXT_NODE) {
      lines[lines.length - 1] += node.textContent;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    switch (node.nodeName) {
      case "lb": {
        const breakAttr = node.getAttribute("break");
        const n = node.getAttribute("n");
        if (n) context.line = n;
        if (breakAttr === "no") {
          lines[lines.length - 1] = lines[lines.length - 1].replace(/\s+$/, "") + "-";
          lines.push("");
        } else {
          lines.push("");
        }
        // Store the TEI line number for this output line
        lineNumbers[lines.length - 1] = context.line;
        return;
      }
      case "div": {
        const type = node.getAttribute("type");
        const n = node.getAttribute("n");
        let prevTextpart = context.textpart;
        if (type === "textpart" && n) {
          if (lines[lines.length - 1].trim() !== "") lines.push("");
          lines.push(`*${n}*`);
          lines.push("");
          context.textpart = n;
        }
        Array.from(node.childNodes).forEach(child => walk(child, lines, footnotes, context, lineNumbers));
        context.textpart = prevTextpart;
        return;
      }
      case "choice": {
        const children = Array.from(node.childNodes).filter(n => n.nodeType === Node.ELEMENT_NODE);
        if (children.length > 0) {
          // Prefer <orig> as main text if present
          let mainIdx = 0, footIdx = 1;
          if (children.length > 1) {
            const origIdx = children.findIndex(child => child.nodeName === "orig");
            if (origIdx !== -1) {
              mainIdx = origIdx;
              footIdx = origIdx === 0 ? 1 : 0;
            }
          }
          // Main text
          walk(children[mainIdx], lines, footnotes, context, lineNumbers);

          // Footnote if present
          if (children.length > 1 && children[footIdx]) {
            let alt = [""];
            let altType = children[footIdx].nodeName;
            let altContext = { ...context, line: context.line };
            let firstLine = altContext.line || null;
            let lastLine = null;

            // Helper to walk and find all line numbers
            function collectLines(node) {
              if (node.nodeType === Node.ELEMENT_NODE) {
                if (node.nodeName === "lb") {
                  const n = node.getAttribute("n");
                  if (n) {
                    // Always update lastLine to the highest found
                    lastLine = n;
                  }
                }
                Array.from(node.childNodes).forEach(collectLines);
              }
            }
            collectLines(children[footIdx]);

            // If no <lb> found, lastLine = firstLine
            if (!lastLine) {
              lastLine = firstLine;
            } else {
              firstLine = firstLine - 1; // if linebreak inside choice, adjust firstLine
            }

            // Now, walk to collect text
            walk(children[footIdx], alt, footnotes, altContext, lineNumbers);

            const footnoteNum = footnotes.length + 1;
            let ctx = "";
            if (context.textpart) ctx += `${context.textpart} `;
            if (firstLine && lastLine && firstLine !== lastLine) {
              ctx += `l.${firstLine}-${lastLine} `;
            } else if (firstLine) {
              ctx += `l.${firstLine} `;
            }
            ctx += `(${altType})`;
            footnotes.push(`${ctx}: ${alt.join("").trim()}`);
            lines[lines.length - 1] += `[^${footnoteNum}]`;
          }
        }
        return;
      }
      case "gap": {
        const reason = node.getAttribute("reason");
        const quantity = node.getAttribute("quantity");
        const unit = node.getAttribute("unit");
        const extent = node.getAttribute("extent");
        if (reason === "illegible" && quantity && unit === "character") {
          lines[lines.length - 1] += "\u2024".repeat(Number(quantity));
        } else if (reason === "lost") {
          if (extent === "unknown" && unit === "line") {
            lines.push("---");
            lines.push("");
          } else {
            lines[lines.length - 1] += "[…]";
          }
        } else {
          lines[lines.length - 1] += "[…]";
        }
        return;
      }
      case "supplied": {
        const reason = node.getAttribute("reason");
        const cert = node.getAttribute("cert");
        lines[lines.length - 1] += "[";
        Array.from(node.childNodes).forEach(child => walk(child, lines, footnotes, context, lineNumbers));
        lines[lines.length - 1] += "]";
        if (reason === "lost" && cert === "low") {
          lines[lines.length - 1] += "?";
        }
        return;
      }
      case "unclear": {
        let text = "";
        Array.from(node.childNodes).forEach(child => {
          if (child.nodeType === Node.TEXT_NODE) {
            text += child.textContent.split("").map(c => c + "\u0323").join("");
          } else {
            walk(child, lines, footnotes, context, lineNumbers); 
          }
        });
        lines[lines.length - 1] += text;
        return;
      }
      case "del": {
        lines[lines.length - 1] += "~~";
        Array.from(node.childNodes).forEach(child => walk(child, lines, footnotes, context, lineNumbers)); 
        lines[lines.length - 1] += "~~";
        return;
      }
      case "add": {
        lines[lines.length - 1] += "{";
        Array.from(node.childNodes).forEach(child => walk(child, lines, footnotes, context, lineNumbers)); 
        lines[lines.length - 1] += "}";
        return;
      }
      case "ex": {
        lines[lines.length - 1] += "(";
        Array.from(node.childNodes).forEach(child => walk(child, lines, footnotes, context, lineNumbers)); 
        lines[lines.length - 1] += ")";
        return;
      }
      case "g": {
        const type = node.getAttribute("type");
        if (type === "stauros") {
          lines[lines.length - 1] += "†";
        } else if (type === "rho-cross") {
          lines[lines.length - 1] += "⳨";
        } else {
          // For other g types, process child nodes normally
          Array.from(node.childNodes).forEach(child => walk(child, lines, footnotes, context, lineNumbers));
        }
        return;
      }
      case "handShift": {
        const newHand = node.getAttribute("new");
        const medium = node.getAttribute("medium");
        if (medium) {
          lines[lines.length - 1] += ` (medium ${medium})`;
        }
        if (newHand) {
          // Extract only the number part after 'm'
          const handNumber = newHand.replace(/^m/, '');
          lines[lines.length - 1] += ` (hand ${handNumber})`;
        }
        return;
      }
      default: {
        Array.from(node.childNodes).forEach(child => walk(child, lines, footnotes, context, lineNumbers));
      }
    }
  }

  try {
    const parser = new window.DOMParser();
    const xml = parser.parseFromString(xmlString, "application/xml");
    const divs = Array.from(xml.getElementsByTagName("div"));
    const targetDiv = divs.find(div => {
      const lang = div.getAttribute("xml:lang") || div.getAttribute("lang");
      const type = div.getAttribute("type");
      return (lang === "grc" && type === "edition");
    });
    let greekText = "";
    if (targetDiv) {
      let lines = [""];
      let footnotes = [];
      let context = { textpart: "", line: "" };
      let lineNumbers = {};
      Array.from(targetDiv.childNodes).forEach(child => walk(child, lines, footnotes, context, lineNumbers));
      // Add line numbers from TEI <lb n="..."/> if enabled
      const INDENT = '\u00A0\u00A0\u00A0\u00A0'; // 4 hard spaces
      const LONG_INDENT = '\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0'; // 6 hard spaces

      greekText = lines.map((line, idx) => {
        const n = lineNumbers[idx];
        if (!showLineNumbers || !n) return line;
        if (n) {
          const nInt = parseInt(n, 10);
          if (!isNaN(nInt) && nInt % 5 === 0) {
            return `${n}${INDENT}${line}`;
          } else if (isNaN(nInt)) {
            return `${n}${INDENT}${line}`;
          } else {
            return `${LONG_INDENT}${line}`;
          }
        }
      }).join("\n").replace(/\s+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
      if (footnotes.length > 0) {
        greekText += "\n\n";
        footnotes.forEach((note, i) => {
          greekText += `[^${i + 1}]: ${note}\n`;
        });
      }
    }
    // Extract TM id
    let tmId = "";
    const idnos = Array.from(xml.getElementsByTagName("idno"));
    const tmIdno = idnos.find(idno => idno.getAttribute("type") === "TM");
    if (tmIdno) tmId = tmIdno.textContent.trim();
    // Extract title
    let title = "";
    const titleEl = xml.getElementsByTagName("title")[0];
    if (titleEl) title = titleEl.textContent.trim();
    return { greekText, tmId, title };
  } catch (e) {
    console.error("Error parsing TEI XML:", e);
    return { greekText: "", tmId: "", title: "" };
  }
}