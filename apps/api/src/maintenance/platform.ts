// The platform services this app builds on: the app switch, numbering,
// record history and the clean-up of a deleted record's platform data.

export { takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";
export { requireWorkspaceApp } from "../workspace-app/gate";
