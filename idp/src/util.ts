export function base64urlEncode(data: ArrayBuffer | Uint8Array | string): string {
  let bytes: Uint8Array;
  if (typeof data === "string") {
    bytes = new TextEncoder().encode(data);
  } else if (ArrayBuffer.isView(data)) {
    bytes = data;
  } else {
    bytes = new Uint8Array(data);
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function base64urlDecode(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const b64 = input.replaceAll("-", "+").replaceAll("_", "/") + pad;
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return buf;
}

export function randomToken(length = 32): string {
  return base64urlEncode(randomBytes(length));
}

export async function sha256(data: string | Uint8Array): Promise<Uint8Array> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return new Uint8Array(buf);
}

export async function sha256Base64url(data: string | Uint8Array): Promise<string> {
  return base64urlEncode(await sha256(data));
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let r = 0;
  for (let i = 0; i < a.length; i++) {
    r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return r === 0;
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

// Parses JSON from a trusted source: data this worker wrote itself (stored
// records and signed cookies) or a secret it was configured with. The caller
// names the shape it expects, and it isn't checked.
export function parseOwnJson<T>(json: string): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return JSON.parse(json) as T;
}

// Where a request came from, as reported by Cloudflare. Each field is null
// when Cloudflare didn't provide it.
export function requestLocation(request: Request) {
  const cf = request.cf;
  const text = (key: "country" | "region" | "city" | "asOrganization") => {
    const value = cf?.[key];
    return typeof value === "string" ? value : null;
  };
  const asn = cf?.asn;
  return {
    country: text("country"),
    region: text("region"),
    city: text("city"),
    asn: typeof asn === "number" ? asn : null,
    asOrganization: text("asOrganization"),
  };
}
