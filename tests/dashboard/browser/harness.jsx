import { createRoot } from "react-dom/client";
import { MobileNav } from "../../../src/components/dashboard/MobileNav";
import { ModeSwitcher } from "../../../src/components/dashboard/ModeSwitcher";
import { SidebarNav } from "../../../src/components/dashboard/SidebarNav";
import { usePathname } from "./path-store.js";

function Panel() {
  return (
    <>
      <ModeSwitcher current="worker" held={["worker", "advertiser"]} />
      <SidebarNav mode="worker" />
      <button type="submit" id="signout">Sign out</button>
    </>
  );
}
function App() {
  const path = usePathname();
  return (
    <div>
      <span id="path">{path}</span>
      <MobileNav brand={<a href="/worker" id="brand">brand</a>}><Panel /></MobileNav>
      <main><a href="#x" id="outside">outside link</a></main>
      <aside id="desktop"><ModeSwitcher current="worker" held={["worker", "advertiser"]} /><SidebarNav mode="worker" /></aside>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
