// Polyfills must load before the protocol package draws any randomness.
import "./src/platform/polyfills";
import { registerRootComponent } from "expo";
import App from "./App";

registerRootComponent(App);
