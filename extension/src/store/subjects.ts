import { DeepSubject } from "subjecto";
import type { CommanderState } from "./types";

export const initialCommanderState = (): CommanderState => ({
  auth: "unknown",
  email: null,
  authError: null,
  visible: true,
  collapsed: false,
  side: "right",
  frame: null,
  place: null,
  agents: [],
  agentId: null,
  agent: null,
  battle: null,
  latest: null,
  decisions: [],
  live: null,
  liveAt: null,
  worth: [],
  tab: "chat",
  savingGeneral: false,
  generalError: null,
  generalSavedAt: null,
  messages: [],
  unread: 0,
  sending: false,
  sendError: null,
  feedError: null,
});

export const $commander = new DeepSubject<CommanderState>(initialCommanderState(), { name: "commander" });
