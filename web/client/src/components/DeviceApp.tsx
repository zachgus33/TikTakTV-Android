import { useState } from "react";
import { Home, Compass, Library, Tv, PanelsTopLeft, CalendarDays, Settings, UserRound } from "lucide-react";
import { IptvView } from "./IptvView";
const tabs = [
  { id: "home", label: "Home", icon: Home },
  { id: "demand", label: "Discover", icon: Compass },
  { id: "library", label: "Library", icon: Library },
  { id: "live", label: "Live TV", icon: Tv },
  { id: "multiview", label: "Multiview", icon: PanelsTopLeft },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "settings", label: "Settings", icon: Settings },
];
export function DeviceApp({ onAccount }: { onAccount(): void }) {
  const [active, setActive] = useState("home");
  const [opened, setOpened] = useState(false);
  function navigate(id: string) {
    setActive(id);
    if (id !== "home") setOpened(true);
  }
  return <div className="app-shell">
    <aside className="rail">
      <img src={import.meta.env.BASE_URL + "Nuvio-icon.png"} alt="TikTakTV" />
      {tabs.map(tab => <button key={tab.id} title={tab.label} aria-label={tab.label}
        className={active === tab.id ? "active" : ""} onClick={() => navigate(tab.id)}><tab.icon /></button>)}
    </aside>
    <header className="topbar device-topbar">
      <img className="device-wordmark" src={import.meta.env.BASE_URL + "nuvio-wordmark.png"} alt="TikTakTV" />
      <button className="icon-button" onClick={onAccount} title="Sign in to an account"><UserRound /></button>
    </header>
    <main className="content">
      {active === "home" && <div className="device-welcome-page">
        <div className="device-welcome">
          <span className="eyebrow">TikTakTV</span>
          <h1>Your entertainment.<br />All in one place.</h1>
          <p>Connect your playlists and add-ons to start watching.</p>
          <div className="device-actions"><button className="primary" onClick={() => navigate("settings")}>Set up TikTakTV</button>
            <button className="secondary" onClick={() => navigate("live")}>Open Live TV</button></div>
        </div>
        <h2>Watch your way</h2>
        <div className="device-destinations">
          {[tabs[3], tabs[1], tabs[4]].map(tab => <button key={tab.id} onClick={() => navigate(tab.id)}>
            <tab.icon /><strong>{tab.label}</strong><span>{tab.id === "live" ? "Your channels and programme guide" :
              tab.id === "demand" ? "Movies and series from your sources" : "Up to four channels together"}</span>
          </button>)}
        </div>
      </div>}
      {opened && <div className="device-view" hidden={active === "home"}>
        <IptvView page={active === "library" ? "demand" : active === "home" ? "live" : active} />
      </div>}
    </main>
    <nav className="bottom-nav device-nav" aria-label="Main navigation">
      {tabs.map(tab => <button key={tab.id} className={active === tab.id ? "active" : ""}
        onClick={() => navigate(tab.id)}><tab.icon /><span>{tab.label}</span></button>)}
    </nav>
  </div>;
}
