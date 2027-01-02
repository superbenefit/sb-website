/**
 * Visual editing annotations (issue #102).
 *
 * EmDash's visual editor acts on elements that carry `data-emdash-ref`, which a
 * template adds by spreading an entry's `edit` proxy onto the element that
 * shows a value: `{...entry.edit}` for the entry, `{...entry.edit.title}` for a
 * field (https://docs.emdashcms.com/reference/api/#contententry;
 * https://docs.emdashcms.com/guides/preview/#complete-example). Outside edit
 * mode the proxy is a no-op and adds nothing to the HTML.
 *
 * What a click does depends on the field's kind (`emdash` toolbar, click
 * handler): a top-level `string` or `text` field is edited in place, an `image`
 * field opens the image popover, a `portableText` field is edited by the inline
 * editor that EmDash's <PortableText> renders, and anything else opens the
 * entry in the admin at that field. A `text` field is edited in place only
 * when the annotated element holds nothing but its text, so annotate the
 * innermost element.
 *
 * Fields inside a block of a `blocks` field cannot be saved from the page (the
 * toolbar writes whole top-level fields), so they take the nested form the
 * proxy documents (`entry.edit['nested.field']`, `emdash`
 * src/visual-editing/editable.ts): a click opens the admin with that block
 * expanded and the field focused (`?field=layout.{key}.{field}`). Checked by
 * `scripts/edit-mode/check.mjs`.
 */
import type { EditProxy, FieldAnnotation } from 'emdash';

/** Attributes to spread onto an element: a field's ref in edit mode, nothing otherwise. */
export type EditAttrs = Partial<FieldAnnotation>;

/** A field's ref, or nothing when there is no entry (a fallback with no CMS value). */
export function fieldRef(edit: EditProxy | undefined | null, field: string): EditAttrs {
  return edit?.[field] ?? {};
}

/**
 * Refs for the fields of one block in a `blocks` field: `ref('heading')`,
 * `ref('items', 0, 'item')` for a repeater item's sub-field, and `ref()` for
 * the blocks field itself (the block's section: a click opens the page's
 * sections in the admin, as EmDash's templates wrap their blocks).
 */
export function blockRefs(edit: EditProxy | undefined | null, blocksField: string, blockKey: string) {
  return (...path: (string | number)[]): EditAttrs =>
    fieldRef(edit, path.length ? [blocksField, blockKey, ...path].join('.') : blocksField);
}
