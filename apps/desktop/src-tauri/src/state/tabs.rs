//! Tablaturas (.gp5) del proyecto, para el pulso de cada canción.
//!
//! Viven en `tabs.json`, un fichero opaco junto al `.ltsession` (como
//! `library.json` y `automation.ltautomation`): el desktop lo escribe, la
//! exportación `.ltset` lo empaqueta y el remoto lo pide por WebSocket. El
//! formato lo define el frontend (canciones, ficheros, enlaces con pistas);
//! aquí sólo se valida que sea JSON y que no sea desmesurado.
//!
//! Sibling `impl DesktopSession` block. No toca el motor de audio ni el
//! modelo de la canción, así que no entra en el historial de deshacer.

use std::fs;
use std::path::Path;

use crate::infra::error::DesktopError;

use super::DesktopSession;

/// Nombre del fichero junto al `.ltsession`.
pub const TABS_FILE_NAME: &str = "tabs.json";

/// Tope del fichero: un set largo con varios `.gp5` por canción cabe de sobra.
const MAX_TABS_BYTES: usize = 48 * 1024 * 1024;

fn invalid_data(message: String) -> DesktopError {
    DesktopError::Io(std::io::Error::new(std::io::ErrorKind::InvalidData, message))
}

impl DesktopSession {
    /// Texto de `tabs.json` del proyecto abierto; vacío si aún no hay tablaturas.
    pub fn read_song_tabs(&self) -> Result<String, DesktopError> {
        let song_dir = self.song_dir.clone().ok_or(DesktopError::NoSongLoaded)?;
        match fs::read_to_string(song_dir.join(TABS_FILE_NAME)) {
            Ok(text) => Ok(text),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            Err(error) => Err(DesktopError::Io(error)),
        }
    }

    /// Sustituye `tabs.json`. Un texto vacío borra el fichero. Escribe a un
    /// temporal y renombra para no dejar un fichero a medias si se corta.
    pub fn write_song_tabs(&mut self, json: &str) -> Result<(), DesktopError> {
        let song_dir = self.song_dir.clone().ok_or(DesktopError::NoSongLoaded)?;
        let target = song_dir.join(TABS_FILE_NAME);
        if json.trim().is_empty() {
            return match fs::remove_file(&target) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(DesktopError::Io(error)),
            };
        }
        if json.len() > MAX_TABS_BYTES {
            return Err(invalid_data(format!(
                "tablaturas demasiado grandes: {} bytes (maximo {})",
                json.len(),
                MAX_TABS_BYTES
            )));
        }
        serde_json::from_str::<serde_json::Value>(json)
            .map_err(|error| invalid_data(format!("tabs.json no es JSON valido: {error}")))?;
        let temp = song_dir.join(format!("{TABS_FILE_NAME}.tmp"));
        fs::write(&temp, json.as_bytes())?;
        fs::rename(&temp, &target)?;
        Ok(())
    }
}

/// Copia `tabs.json` a la carpeta de un proyecto nuevo (Guardar como). Si no
/// existe o falla, no pasa nada: las tablaturas son un añadido opcional.
pub fn copy_tabs_sidecar(source_song_dir: &Path, target_song_dir: &Path) {
    if source_song_dir == target_song_dir {
        return;
    }
    let source = source_song_dir.join(TABS_FILE_NAME);
    if source.is_file() {
        let _ = fs::copy(&source, target_song_dir.join(TABS_FILE_NAME));
    }
}
