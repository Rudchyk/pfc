import { serializeJsonLd } from './policy';

export function JsonLd({ value }: { value: object | null }) {
  return value ? (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(value) }}
    />
  ) : null;
}
