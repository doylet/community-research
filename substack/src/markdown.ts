import { createDocument } from "@mixmark-io/domino"
import TurndownService from "turndown"

const WIDGETS = /\b(subscription-widget|button-wrapper|image-link-expand|digest-post-embed)/

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" })
turndown.addRule("widgets", { filter: (n) => WIDGETS.test(n.getAttribute("class") ?? ""), replacement: () => "" })
turndown.addRule("imageLinks", {
  filter: (n) => n.nodeName === "A" && /\bimage-link\b/.test(n.getAttribute("class") ?? ""),
  replacement: (content) => content,
})
turndown.addRule("images", {
  filter: "img",
  replacement: (_, n) => {
    const alt = (n as unknown as { getAttribute(k: string): string | null }).getAttribute("alt")?.trim()
    return alt ? `[image: ${alt}]` : ""
  },
})
turndown.remove(["script", "style", "button", "form"])

// Parse here: the turndown build that bundlers pick for Workers expects a browser DOMParser.
export const toMarkdown = (html: string) => turndown.turndown(createDocument(html).body).replace(/\n{3,}/g, "\n\n").trim()
export const countWords = (html: string) => html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length
