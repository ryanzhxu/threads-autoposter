import { escapeHtml, renderPage, safeHref } from "./render.js";
import { splitThreadSegments } from "../lib/text.js";
import type { Product } from "../../worker/traffic/repository.js";

export interface ComposePageInput {
  products: Product[];
  body?: string;
  flash?: string;
  appName?: string;
}

export function renderComposePage(input: ComposePageInput): string {
  const body = input.body ?? "";
  const segments = body.trim() ? splitThreadSegments(body, "") : [];

  const productOptions = input.products
    .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} — ${escapeHtml(p.url)}</option>`)
    .join("");

  return renderPage({
    title: "Compose",
    active: "/compose",
    appName: input.appName,
    flash: input.flash,
    body: `
      <article class="card">
        <h2>Compose a post</h2>
        <p class="muted">Pick the app you are promoting. The tracked link is created and appended for you, so there is nothing to copy between screens.</p>
        ${input.products.length === 0 ? `<p class="muted">No product is registered yet. Add one on <a href="/products">Products</a> first.</p>` : `
        <form method="post" action="/compose">
          <p><label>Product<br /><select name="productId" required>${productOptions}</select></label></p>
          <p><label>Locale<br /><select name="locale"><option value="en">en</option><option value="yue">yue</option></select></label></p>
          <p><label>Body<br /><textarea name="body" rows="8" required>${escapeHtml(body)}</textarea></label></p>
          <p><label><input type="checkbox" name="createLink" checked /> Create a tracked short link and append it</label></p>
          <div class="actions"><button class="button" type="submit">Save as draft</button></div>
        </form>`}
      </article>
      <article class="card" style="margin-top:18px;">
        <h2>Thread preview</h2>
        ${segments.length === 0 ? `<p class="muted">Segments appear here after you save. Threads splits long posts, and this is where you check the split before it goes out.</p>` : ""}
        ${segments.map((segment, index) => `
          <div style="padding:10px 0; border-bottom:1px solid var(--line);">
            <p class="muted mono">${index + 1} of ${segments.length}</p>
            <p>${escapeHtml(segment)}</p>
          </div>`).join("")}
      </article>
      <article class="card" style="margin-top:18px;">
        <h2>Products</h2>
        <table class="table">
          <thead><tr><th>Name</th><th>Destination</th></tr></thead>
          <tbody>${input.products.map((p) => `<tr><td>${escapeHtml(p.name)}</td><td><a href="${safeHref(p.url)}">${escapeHtml(p.url)}</a></td></tr>`).join("")}</tbody>
        </table>
      </article>`
  });
}
