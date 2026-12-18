//! Tablaturas del proyecto. Ver `state/tabs.rs`.

use tauri::State;

use crate::infra::error::DesktopError;
use crate::state::DesktopState;

/// Texto de `tabs.json` del proyecto (vacío si no hay tablaturas).
#[tauri::command(async)]
pub fn get_song_tabs(state: State<'_, DesktopState>) -> Result<String, String> {
    let session = state
        .session
        .lock()
        .map_err(|_| DesktopError::StatePoisoned.to_string())?;
    session.read_song_tabs().map_err(|error| error.to_string())
}

/// Guarda `tabs.json`; un texto vacío lo borra.
#[tauri::command(async)]
pub fn set_song_tabs(json: String, state: State<'_, DesktopState>) -> Result<(), String> {
    let mut session = state
        .session
        .lock()
        .map_err(|_| DesktopError::StatePoisoned.to_string())?;
    session
        .write_song_tabs(&json)
        .map_err(|error| error.to_string())
}
