/** What the contact form and its action (src/actions/contact.ts) share. */

/** What a message can be about: the key is the form's value and `/contact/?topic=`, the text its label and the start of the email's subject. */
export const TOPICS = {
  service: 'Using a service',
  join: 'Joining as a team',
  other: 'Something else',
} as const;
export type Topic = keyof typeof TOPICS;

/** Shown when a message was not sent for a reason the visitor can't fix. */
export const NOT_SENT = 'We could not send your message. It is still in the form, so you can try again in a few minutes.';
