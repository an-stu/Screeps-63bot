/**
 * In-game HTML dashboard adapter.
 *
 * ScreepsDashboard is a React/Tauri app and cannot run inside the Screeps VM.
 * This adapter renders the same operational data through the console's rich
 * HTML output, using the Dashboard's dark metric-card + table layout:
 *
 *   panel()          // all owned rooms
 *   panel("all")     // all owned rooms
 *   panel("W31N55")  // one room detail
 *
 * The old RoomVisual text panel was intentionally removed: it could not match
 * the source dashboard format and was hard to read in a room view.
 */
let pro = {
    render() {
        // Console HTML is on-demand only; never redraw from the tick loop.
        return false;
    },
    show(roomName) {
        if (!global.ConsoleDashboard || typeof ConsoleDashboard.show !== "function")
            return "console dashboard unavailable";
        delete Memory.roomPanel;
        return ConsoleDashboard.show(roomName && roomName !== "all" ? roomName : undefined);
    },
};

global.HelperRoomPanel = pro;
global.panel = roomName => pro.show(roomName);
global.panel.help = 'panel() / panel("all") for the dashboard; panel("W31N55") for one room.';
