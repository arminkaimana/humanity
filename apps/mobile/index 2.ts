// Polyfills must load before the protocol package draws any randomness.
import "./src/platform/polyfills";
import { registerRootComponent } from "expo";
// Defines the Guardian background task at start-up, so the system can run it while the app is closed.
import "./src/platform/background";
import App from "./App";

registerRootComponent(App);
