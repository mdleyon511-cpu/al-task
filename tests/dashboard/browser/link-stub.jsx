import { setPath } from "./path-store.js";
// Test stand-in for next/link: client-side "navigation" that only changes the stubbed pathname.
export default function Link({ href, children, ...rest }) {
  return <a href={href} {...rest} onClick={(e) => { e.preventDefault(); setPath(href); }}>{children}</a>;
}
