//! Installer languages. The English text is the key; a missing row falls back to English.

pub const LANGS: [(&str, &str); 8] = [
    ("English", "en"),
    ("Polski", "pl"),
    ("Deutsch", "de"),
    ("Français", "fr"),
    ("Español", "es"),
    ("Italiano", "it"),
    ("Українська", "uk"),
    ("Čeština", "cs"),
];

const ROWS: &[[&str; 8]] = &[
    ["Leave tracks in snow, not on the web.", "Swój ślad zostawiaj na śniegu, nie w sieci.", "Hinterlasse Spuren im Schnee, nicht im Netz.", "Laissez vos traces dans la neige, pas sur le web.", "Deja tus huellas en la nieve, no en la red.", "Lascia le tue tracce sulla neve, non sul web.", "Залишай сліди на снігу, а не в мережі.", "Stopy nech ve sněhu, ne na webu."],
    ["Install location", "Miejsce instalacji", "Installationsort", "Dossier d'installation", "Ubicación de instalación", "Cartella di installazione", "Папка встановлення", "Umístění instalace"],
    ["Browse", "Przeglądaj", "Durchsuchen", "Parcourir", "Examinar", "Sfoglia", "Огляд", "Procházet"],
    ["Choose where to install Cold Fox", "Wybierz, gdzie zainstalować Cold Fox", "Wähle, wo Cold Fox installiert wird", "Choisissez où installer Cold Fox", "Elige dónde instalar Cold Fox", "Scegli dove installare Cold Fox", "Виберіть, куди встановити Cold Fox", "Vyber, kam nainstalovat Cold Fox"],
    ["Add a shortcut on the desktop", "Dodaj skrót na pulpicie", "Verknüpfung auf dem Desktop erstellen", "Ajouter un raccourci sur le bureau", "Añadir un acceso directo en el escritorio", "Aggiungi un collegamento sul desktop", "Додати ярлик на робочому столі", "Přidat zástupce na plochu"],
    ["Open Cold Fox when setup finishes", "Otwórz Cold Fox po zakończeniu instalacji", "Cold Fox nach der Installation öffnen", "Ouvrir Cold Fox à la fin de l'installation", "Abrir Cold Fox al terminar la instalación", "Apri Cold Fox al termine dell'installazione", "Відкрити Cold Fox після встановлення", "Po dokončení instalace otevřít Cold Fox"],
    ["The first time it runs, Cold Fox opens a short setup of its own: look, search engine, sleeping tabs, and importing bookmarks and history from other browsers.", "Przy pierwszym uruchomieniu Cold Fox otworzy własną krótką konfigurację: wygląd, wyszukiwarka, usypianie kart oraz import zakładek i historii z innych przeglądarek.", "Beim ersten Start öffnet Cold Fox eine kurze eigene Einrichtung: Aussehen, Suchmaschine, schlafende Tabs sowie Import von Lesezeichen und Verlauf aus anderen Browsern.", "Au premier lancement, Cold Fox ouvre sa propre configuration rapide : apparence, moteur de recherche, onglets en veille et import des favoris et de l'historique d'autres navigateurs.", "La primera vez que se abre, Cold Fox muestra su propia configuración rápida: aspecto, buscador, pestañas en reposo e importación de marcadores e historial de otros navegadores.", "Al primo avvio Cold Fox apre una breve configurazione: aspetto, motore di ricerca, schede in sospensione e importazione di segnalibri e cronologia da altri browser.", "Під час першого запуску Cold Fox відкриє власне коротке налаштування: вигляд, пошукова система, сплячі вкладки, а також імпорт закладок та історії з інших браузерів.", "Při prvním spuštění Cold Fox otevře vlastní krátké nastavení: vzhled, vyhledávač, spící karty a import záložek a historie z jiných prohlížečů."],
    ["Version", "Wersja", "Version", "Version", "Versión", "Versione", "Версія", "Verze"],
    ["about", "około", "etwa", "environ", "unos", "circa", "близько", "asi"],
    ["no administrator rights needed", "nie wymaga praw administratora", "keine Administratorrechte nötig", "aucun droit administrateur requis", "no requiere permisos de administrador", "non servono diritti di amministratore", "права адміністратора не потрібні", "nevyžaduje práva správce"],
    ["Install", "Zainstaluj", "Installieren", "Installer", "Instalar", "Installa", "Встановити", "Nainstalovat"],
    ["Uninstall Cold Fox?", "Odinstalować Cold Fox?", "Cold Fox deinstallieren?", "Désinstaller Cold Fox ?", "¿Desinstalar Cold Fox?", "Disinstallare Cold Fox?", "Видалити Cold Fox?", "Odinstalovat Cold Fox?"],
    ["This removes the browser, its shortcuts and registry entries.", "Usunie przeglądarkę, jej skróty i wpisy w rejestrze.", "Entfernt den Browser, seine Verknüpfungen und Registry-Einträge.", "Supprime le navigateur, ses raccourcis et ses entrées de registre.", "Elimina el navegador, sus accesos directos y entradas del registro.", "Rimuove il browser, i suoi collegamenti e le voci del registro.", "Видаляє браузер, його ярлики та записи в реєстрі.", "Odstraní prohlížeč, jeho zástupce a položky v registru."],
    ["Also delete my bookmarks, history, logins and settings", "Usuń też moje zakładki, historię, logowania i ustawienia", "Auch meine Lesezeichen, meinen Verlauf, Logins und Einstellungen löschen", "Supprimer aussi mes favoris, mon historique, mes identifiants et mes réglages", "Borrar también mis marcadores, historial, inicios de sesión y ajustes", "Elimina anche segnalibri, cronologia, accessi e impostazioni", "Видалити також мої закладки, історію, логіни та налаштування", "Smazat také záložky, historii, přihlášení a nastavení"],
    ["Uninstall", "Odinstaluj", "Deinstallieren", "Désinstaller", "Desinstalar", "Disinstalla", "Видалити", "Odinstalovat"],
    ["Cancel", "Anuluj", "Abbrechen", "Annuler", "Cancelar", "Annulla", "Скасувати", "Zrušit"],
    ["Installing Cold Fox", "Instalowanie Cold Fox", "Cold Fox wird installiert", "Installation de Cold Fox", "Instalando Cold Fox", "Installazione di Cold Fox", "Встановлення Cold Fox", "Instalace Cold Fox"],
    ["Uninstalling Cold Fox", "Odinstalowywanie Cold Fox", "Cold Fox wird deinstalliert", "Désinstallation de Cold Fox", "Desinstalando Cold Fox", "Disinstallazione di Cold Fox", "Видалення Cold Fox", "Odinstalace Cold Fox"],
    ["One moment...", "Chwileczkę...", "Einen Moment ...", "Un instant...", "Un momento...", "Un momento...", "Хвилинку...", "Okamžik..."],
    ["Cold Fox is ready", "Cold Fox jest gotowy", "Cold Fox ist bereit", "Cold Fox est prêt", "Cold Fox está listo", "Cold Fox è pronto", "Cold Fox готовий", "Cold Fox je připraven"],
    ["You can open it from the Start menu.", "Możesz go otworzyć z menu Start.", "Du kannst ihn über das Startmenü öffnen.", "Vous pouvez l'ouvrir depuis le menu Démarrer.", "Puedes abrirlo desde el menú Inicio.", "Puoi aprirlo dal menu Start.", "Його можна відкрити з меню «Пуск».", "Můžeš ho otevřít z nabídky Start."],
    ["Cold Fox was removed", "Cold Fox został usunięty", "Cold Fox wurde entfernt", "Cold Fox a été supprimé", "Cold Fox se ha eliminado", "Cold Fox è stato rimosso", "Cold Fox видалено", "Cold Fox byl odstraněn"],
    ["Thanks for trying it.", "Dzięki za wypróbowanie.", "Danke fürs Ausprobieren.", "Merci de l'avoir essayé.", "Gracias por probarlo.", "Grazie per averlo provato.", "Дякуємо, що спробували.", "Díky, že jsi to zkusil."],
    ["Close", "Zamknij", "Schließen", "Fermer", "Cerrar", "Chiudi", "Закрити", "Zavřít"],
    ["Open Cold Fox", "Otwórz Cold Fox", "Cold Fox öffnen", "Ouvrir Cold Fox", "Abrir Cold Fox", "Apri Cold Fox", "Відкрити Cold Fox", "Otevřít Cold Fox"],
    ["Something went wrong", "Coś poszło nie tak", "Etwas ist schiefgelaufen", "Une erreur est survenue", "Algo salió mal", "Qualcosa è andato storto", "Щось пішло не так", "Něco se pokazilo"],
    ["It did not finish. You can try again.", "Nie udało się dokończyć. Możesz spróbować ponownie.", "Der Vorgang wurde nicht abgeschlossen. Du kannst es erneut versuchen.", "L'opération n'a pas abouti. Vous pouvez réessayer.", "No se ha podido completar. Puedes intentarlo de nuevo.", "L'operazione non è stata completata. Puoi riprovare.", "Не вдалося завершити. Можна спробувати ще раз.", "Nepodařilo se to dokončit. Můžeš to zkusit znovu."],
    ["Try again", "Spróbuj ponownie", "Erneut versuchen", "Réessayer", "Reintentar", "Riprova", "Спробувати ще раз", "Zkusit znovu"],
    ["Closing Cold Fox if it is running", "Zamykanie Cold Fox, jeśli działa", "Cold Fox wird beendet, falls er läuft", "Fermeture de Cold Fox s'il est ouvert", "Cerrando Cold Fox si está abierto", "Chiusura di Cold Fox se è aperto", "Закриття Cold Fox, якщо він запущений", "Zavírání Cold Fox, pokud běží"],
    ["Preparing the folder", "Przygotowanie folderu", "Ordner wird vorbereitet", "Préparation du dossier", "Preparando la carpeta", "Preparazione della cartella", "Підготовка папки", "Příprava složky"],
    ["Unpacking", "Rozpakowywanie", "Entpacken", "Décompression", "Descomprimiendo", "Estrazione", "Розпакування", "Rozbalování"],
    ["Adding the uninstaller", "Dodawanie dezinstalatora", "Deinstallationsprogramm wird hinzugefügt", "Ajout du désinstallateur", "Añadiendo el desinstalador", "Aggiunta del programma di disinstallazione", "Додавання програми видалення", "Přidávání odinstalátoru"],
    ["Creating shortcuts", "Tworzenie skrótów", "Verknüpfungen werden erstellt", "Création des raccourcis", "Creando accesos directos", "Creazione dei collegamenti", "Створення ярликів", "Vytváření zástupců"],
    ["Registering with Windows", "Rejestracja w systemie Windows", "Registrierung in Windows", "Enregistrement dans Windows", "Registrando en Windows", "Registrazione in Windows", "Реєстрація у Windows", "Registrace ve Windows"],
    ["Done", "Gotowe", "Fertig", "Terminé", "Listo", "Fatto", "Готово", "Hotovo"],
    ["Closing Cold Fox", "Zamykanie Cold Fox", "Cold Fox wird beendet", "Fermeture de Cold Fox", "Cerrando Cold Fox", "Chiusura di Cold Fox", "Закриття Cold Fox", "Zavírání Cold Fox"],
    ["Removing shortcuts", "Usuwanie skrótów", "Verknüpfungen werden entfernt", "Suppression des raccourcis", "Quitando accesos directos", "Rimozione dei collegamenti", "Видалення ярликів", "Odstraňování zástupců"],
    ["Cleaning the registry", "Czyszczenie rejestru", "Registry wird bereinigt", "Nettoyage du registre", "Limpiando el registro", "Pulizia del registro", "Очищення реєстру", "Čištění registru"],
    ["Removing your bookmarks, history and settings", "Usuwanie zakładek, historii i ustawień", "Lesezeichen, Verlauf und Einstellungen werden entfernt", "Suppression des favoris, de l'historique et des réglages", "Eliminando marcadores, historial y ajustes", "Rimozione di segnalibri, cronologia e impostazioni", "Видалення закладок, історії та налаштувань", "Odstraňování záložek, historie a nastavení"],
    ["Removing files", "Usuwanie plików", "Dateien werden entfernt", "Suppression des fichiers", "Eliminando archivos", "Rimozione dei file", "Видалення файлів", "Odstraňování souborů"],
    ["made together with Vexocode", "tworzone razem z Vexocode", "gemeinsam mit Vexocode entwickelt", "créé avec Vexocode", "creado junto con Vexocode", "creato insieme a Vexocode", "створено разом із Vexocode", "vyvíjeno společně s Vexocode"],
];

/// Index into LANGS for the Windows display language (English when unknown).
pub fn detect() -> usize {
    let name = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(r"Control Panel\International")
        .and_then(|k| k.get_value::<String, _>("LocaleName"))
        .unwrap_or_default()
        .to_lowercase();
    LANGS.iter().position(|(_, c)| name.starts_with(c)).unwrap_or(0)
}

/// Translate an English UI string.
pub fn tr(lang: usize, en: &str) -> String {
    if lang == 0 {
        return en.to_string();
    }
    if let Some(rest) = en.strip_prefix("Unpacking ") {
        return format!("{} {rest}", tr(lang, "Unpacking"));
    }
    ROWS.iter().find(|r| r[0] == en).map(|r| r[lang].to_string()).unwrap_or_else(|| en.to_string())
}
