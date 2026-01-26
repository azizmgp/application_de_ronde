# Architecture - Diagrammes Mermaid

## 📊 Vue d'ensemble de l'architecture

```mermaid
graph TB
    subgraph "Application Electron Desktop"
        UI[Interface Utilisateur<br/>HTML/CSS/JS]
        PRELOAD[Preload Bridge<br/>IPC Security]
        MAIN[Main Process<br/>Node.js Backend]
    end
    
    subgraph "Détection Réseau"
        NETWORK[Network Indicator<br/>Ping + Events]
    end
    
    subgraph "Mode Online 🟢"
        PG[(PostgreSQL<br/>Serveur Central)]
        MINIO[MinIO<br/>S3 Storage]
    end
    
    subgraph "Mode Offline 🟠"
        SQLITE[(SQLite<br/>Base Locale)]
        FS[File System<br/>Storage Local]
    end
    
    subgraph "File d'Attente"
        QUEUE[(pending_actions<br/>SQLite)]
        WORKER[Action Queue<br/>Worker]
    end
    
    UI --> PRELOAD
    PRELOAD --> MAIN
    NETWORK --> |online| PG
    NETWORK --> |online| MINIO
    NETWORK --> |offline| SQLITE
    NETWORK --> |offline| FS
    MAIN --> PG
    MAIN --> MINIO
    MAIN --> SQLITE
    MAIN --> FS
    MAIN --> QUEUE
    WORKER --> QUEUE
    
    style UI fill:#e3f2fd
    style NETWORK fill:#fff3e0
    style PG fill:#c8e6c9
    style MINIO fill:#c8e6c9
    style SQLITE fill:#ffccbc
    style FS fill:#ffccbc
    style QUEUE fill:#f3e5f5
```

## 🔄 Flux de création d'une ronde

```mermaid
sequenceDiagram
    actor User as Utilisateur
    participant UI as Interface
    participant Main as Main Process
    participant Network as Network Detector
    participant DB as Database
    participant Storage as Storage
    
    User->>UI: Démarrer nouvelle ronde
    UI->>Main: IPC: create-ronde
    Main->>Network: Vérifier connexion
    
    alt Mode Online
        Network-->>Main: online=true
        Main->>DB: INSERT INTO rondes (PostgreSQL)
        Main->>Storage: Upload photos (MinIO)
        DB-->>Main: ID: A-0149
        Main-->>UI: success + rondeId
    else Mode Offline
        Network-->>Main: online=false
        Main->>DB: INSERT INTO rondes_offline (SQLite)
        Main->>Storage: Save photos (FileSystem)
        DB-->>Main: ID: A-0149-O
        Main-->>UI: success + rondeId
    end
    
    UI-->>User: Ronde créée
```

## ✉️ Flux d'envoi d'email

```mermaid
sequenceDiagram
    actor User as Utilisateur
    participant UI as Interface
    participant Main as Main Process
    participant Queue as pending_actions
    participant SMTP as Serveur Email
    
    User->>UI: Valider rapport
    UI->>Main: IPC: marquer-ronde-validee
    Main->>Queue: INSERT action SEND_EMAIL<br/>status=PENDING
    Queue-->>Main: actionId
    Main-->>UI: Validation OK
    UI-->>User: Toast: Rapport validé ✅<br/>Boutons activés 🟠
    
    Note over User,SMTP: Plus tard...
    
    User->>UI: Clic "Envoyer par mail"
    UI->>Main: IPC: process-manual-action
    Main->>Queue: SELECT action WHERE id=...
    Queue-->>Main: action data
    Main->>SMTP: Send email (Nodemailer)
    SMTP-->>Main: Email sent
    Main->>Queue: UPDATE status=DONE
    Main-->>UI: success
    UI-->>User: Toast: Email envoyé ✅
```

## 🔄 Flux de synchronisation Offline → Online

```mermaid
sequenceDiagram
    actor User as Utilisateur
    participant UI as Historique
    participant Main as Main Process
    participant SQLite as SQLite Local
    participant PG as PostgreSQL
    participant MinIO as MinIO
    
    User->>UI: Clic "Synchroniser" sur ronde offline
    UI->>Main: IPC: sync-ronde-offline<br/>rondeId: A-0149-O
    
    Main->>SQLite: SELECT * FROM rondes_offline<br/>WHERE id_lisible='A-0149-O'
    SQLite-->>Main: ronde data
    
    Main->>PG: INSERT INTO rondes<br/>(sans suffixe -O)
    PG-->>Main: Nouveau ID: A-0150
    
    Main->>SQLite: SELECT photos WHERE ronde='A-0149-O'
    SQLite-->>Main: photo paths
    
    loop Pour chaque photo
        Main->>MinIO: Upload photo
        MinIO-->>Main: URL
    end
    
    Main->>PG: INSERT INTO rapports
    PG-->>Main: rapport created
    
    Main->>SQLite: UPDATE rondes_offline<br/>SET sync_status='synced'<br/>id_lisible='A-0150'
    
    Main-->>UI: sync success
    UI-->>User: Toast: Synchronisation réussie ✅
```

## 🌐 Architecture en couches

```mermaid
graph TD
    subgraph "Couche 1: UI (Renderer)"
        HTML[Pages HTML]
        JS[JavaScript]
        CSS[Styles CSS]
        COMP[Composants<br/>network-indicator]
    end
    
    subgraph "Couche 2: Security Bridge"
        PRELOAD[preload.js<br/>IPC Whitelist]
    end
    
    subgraph "Couche 3: Backend Logic"
        MAIN[main.js<br/>IPC Handlers]
    end
    
    subgraph "Couche 4: Services"
        HYBRID_DB[HybridDBService]
        HYBRID_MINIO[HybridMinioService]
        ACTION_Q[ActionQueueService]
        EMAIL_S[EmailService]
        PDF_S[PDFService]
    end
    
    subgraph "Couche 5: Persistance"
        PG[(PostgreSQL)]
        SQLITE[(SQLite)]
        MINIO_S[MinIO]
        FS_S[FileSystem]
    end
    
    HTML --> PRELOAD
    JS --> PRELOAD
    CSS --> PRELOAD
    COMP --> PRELOAD
    
    PRELOAD --> MAIN
    
    MAIN --> HYBRID_DB
    MAIN --> HYBRID_MINIO
    MAIN --> ACTION_Q
    MAIN --> EMAIL_S
    MAIN --> PDF_S
    
    HYBRID_DB --> PG
    HYBRID_DB --> SQLITE
    HYBRID_MINIO --> MINIO_S
    HYBRID_MINIO --> FS_S
    ACTION_Q --> SQLITE
    EMAIL_S --> MINIO_S
    PDF_S --> PG
    
    style HTML fill:#e3f2fd
    style PRELOAD fill:#fff9c4
    style MAIN fill:#c8e6c9
    style HYBRID_DB fill:#f8bbd0
    style PG fill:#c8e6c9
    style SQLITE fill:#ffccbc
```

## 📊 États de la file d'attente

```mermaid
stateDiagram-v2
    [*] --> PENDING: Rapport validé<br/>Action créée
    
    PENDING --> PROCESSING: User clique<br/>"Envoyer"
    
    PROCESSING --> DONE: Email envoyé<br/>avec succès
    PROCESSING --> ERROR: Erreur SMTP<br/>ou réseau
    
    ERROR --> PENDING: Retry manuel
    
    DONE --> [*]: Action terminée<br/>(peut être supprimée)
    
    note right of PENDING
        En attente d'envoi manuel
        Filtré par user_email
    end note
    
    note right of DONE
        Visible dans historique
        Bouton "Déjà envoyé" désactivé
    end note
```

## 🔀 Basculement Online/Offline

```mermaid
graph LR
    subgraph "État Initial"
        ONLINE[Mode Online 🟢<br/>PostgreSQL + MinIO]
    end
    
    subgraph "Détection"
        PING[Network Ping<br/>Échec 3 targets]
        EVENT[Event: offline]
    end
    
    subgraph "Basculement"
        SWITCH[app_mode='offline'<br/>Event dispatché]
    end
    
    subgraph "Nouvel État"
        OFFLINE[Mode Offline 🟠<br/>SQLite + FileSystem]
    end
    
    ONLINE --> PING
    ONLINE --> EVENT
    PING --> SWITCH
    EVENT --> SWITCH
    SWITCH --> OFFLINE
    
    subgraph "Reconnexion"
        REPING[Network Ping<br/>Succès 1+ target]
        REVENT[Event: online]
    end
    
    OFFLINE --> REPING
    OFFLINE --> REVENT
    REPING --> SWITCH2[app_mode='online'<br/>Event dispatché]
    REVENT --> SWITCH2
    SWITCH2 --> ONLINE
    
    style ONLINE fill:#c8e6c9
    style OFFLINE fill:#ffccbc
    style SWITCH fill:#fff3e0
    style SWITCH2 fill:#fff3e0
```

## 🎯 Gestion des utilisateurs selon le mode

```mermaid
flowchart TD
    START([User ouvre<br/>Gestion Utilisateurs])
    
    START --> CHECK{Vérifier<br/>app_mode}
    
    CHECK -->|online| ENABLE[✅ Fonctionnalités activées<br/>• Ajouter utilisateur<br/>• Modifier<br/>• Supprimer]
    
    CHECK -->|offline| DISABLE[⛔ Fonctionnalités désactivées<br/>• Banner warning affiché<br/>• Boutons grisés<br/>• Form submit bloqué]
    
    ENABLE --> ACTION{Action admin}
    ACTION -->|Ajouter| ADD[INSERT INTO users<br/>PostgreSQL]
    ACTION -->|Modifier| UPDATE[UPDATE users<br/>PostgreSQL]
    ACTION -->|Supprimer| DELETE[DELETE FROM users<br/>PostgreSQL]
    
    ADD --> SUCCESS[✅ Succès]
    UPDATE --> SUCCESS
    DELETE --> SUCCESS
    
    DISABLE --> WAIT[Attente reconnexion]
    WAIT --> RECONNECT[Event:<br/>app-mode-changed<br/>online]
    RECONNECT --> ENABLE
    
    style ENABLE fill:#c8e6c9
    style DISABLE fill:#ffccbc
    style SUCCESS fill:#a5d6a7
```

## 📝 Cycle de vie d'un rapport

```mermaid
graph LR
    START([Début ronde])
    
    START --> ETAPES[Exécution<br/>Étapes + Vérifs]
    ETAPES --> FIN[Fin ronde<br/>statut=termine]
    FIN --> RAPPORT[Génération<br/>rapport HTML]
    
    RAPPORT --> VALIDATION{Validation}
    
    VALIDATION -->|❌ Non validé| ATTENTE[Boutons grisés<br/>Export/Email bloqués]
    
    VALIDATION -->|✅ Validé| VALIDE[rapport_valide=TRUE<br/>Boutons activés 🟠]
    
    VALIDE --> ACTION_EMAIL[Action SEND_EMAIL<br/>créée (PENDING)]
    
    ATTENTE -.retry.-> VALIDATION
    
    ACTION_EMAIL --> CHOIX{Utilisateur}
    
    CHOIX -->|Export PDF| PDF[Génération PDF<br/>html2pdf.js]
    PDF --> SAVE_PDF[Sauvegarde<br/>MinIO/FileSystem]
    
    CHOIX -->|Envoyer Email| MODAL[Modal destinataires<br/>☑️ Pré-configurés<br/>✍️ Manuels]
    MODAL --> SEND[Envoi SMTP<br/>Nodemailer]
    SEND --> UPDATE[Action status=DONE]
    
    SAVE_PDF --> END([Fin])
    UPDATE --> END
    
    style VALIDE fill:#c8e6c9
    style ATTENTE fill:#ffccbc
    style UPDATE fill:#a5d6a7
```

## 🗄️ Schéma de base de données SQLite (Offline)

```mermaid
erDiagram
    rondes_offline ||--o{ rapports_offline : "has"
    rondes_offline ||--o{ photos_offline : "has"
    rondes_offline }o--|| ronde_types_offline : "references"
    
    rondes_offline {
        integer id PK
        text id_lisible
        text user_offline_email
        integer type_id FK
        datetime date_debut
        datetime date_fin
        text statut
        text commentaire
        integer progression
        text site
        text sync_status
        text verifications_data
    }
    
    rapports_offline {
        integer id PK
        text ronde_offline_id FK
        text rapport_html
        text rapport_pdf_path
        datetime created_at
    }
    
    photos_offline {
        integer id PK
        text ronde_id FK
        text photo_path
        integer etape_numero
        integer verification_numero
        datetime created_at
    }
    
    ronde_types_offline {
        integer id PK
        text nom
        text description
        text fichier_excel_path
    }
    
    pending_actions {
        integer id PK
        text type
        text payload
        text status
        datetime created_at
        datetime processed_at
        text error
    }
```

## 🔐 Flux d'authentification

```mermaid
sequenceDiagram
    actor User as Utilisateur
    participant UI as Page Login
    participant Main as Main Process
    participant DB as Database
    
    User->>UI: Entre email + password
    UI->>Main: IPC: authenticate-user
    Main->>DB: SELECT * FROM users<br/>WHERE email=?
    
    alt Utilisateur trouvé
        DB-->>Main: user data (hash)
        Main->>Main: bcrypt.compare(password, hash)
        
        alt Mot de passe correct
            Main-->>UI: success + user data<br/>(id, nom, prenom, role)
            UI->>UI: localStorage.setItem('user')
            UI-->>User: Redirection page_accueil
        else Mot de passe incorrect
            Main-->>UI: error: "Identifiants invalides"
            UI-->>User: Toast error ❌
        end
    else Utilisateur non trouvé
        DB-->>Main: null
        Main-->>UI: error: "Utilisateur introuvable"
        UI-->>User: Toast error ❌
    end
```

---

## 📌 Notes d'utilisation Mermaid

Ces diagrammes peuvent être rendus dans :
- GitHub (natif)
- GitLab (natif)  
- VS Code (extension Mermaid)
- Miro (import Markdown)
- Notion (import Markdown)
- Confluence (plugin Mermaid)

Pour éditer en live : https://mermaid.live/
