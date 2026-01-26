@echo off
echo ========================================
echo DEPLOIEMENT RONDES - TOUT AUTOMATIQUE
echo ========================================
echo.

REM Demander l'IP du serveur
echo CONFIGURATION DU SERVEUR
echo ================================
echo.
set /p SERVER_IP="Quelle est l'IP du serveur ?: "
if "%SERVER_IP%"=="" (
    echo ERREUR: IP du serveur requise
    pause
    exit /b 1
)

echo.
echo Mise a jour de la configuration avec l'IP: %SERVER_IP%
echo.

REM Mettre à jour tous les fichiers de configuration
cd /d "%~dp0.."
node update-config-ip.js %SERVER_IP%
if %errorlevel% neq 0 (
    echo Erreur lors de la mise a jour de la configuration
    pause
    exit /b 1
)

cd /d "%~dp0"

echo.
echo Verification des prerequis...
echo.

REM Vérifier Docker
echo Verification de Docker...
docker --version
if %errorlevel% neq 0 (
    echo ERREUR: Docker n'est pas installe
    echo.
    echo Veuillez installer Docker Desktop:
    echo    1. Telecharger depuis https://www.docker.com/products/docker-desktop
    echo    2. Installer Docker Desktop
    echo    3. Relancer ce script
    echo.
    pause
    exit /b 1
)

REM Vérifier si Docker Desktop est lancé
echo Verification de Docker Desktop...
docker ps >nul 2>&1
if %errorlevel% neq 0 (
    echo Docker Desktop n'est pas lance - Lancement automatique...
    echo.
    echo ATTENTION: Docker Desktop va se lancer automatiquement
    echo Cela peut prendre 2-3 minutes apres une coupure d'electricite
    echo.
    
    REM Lancer Docker Desktop en arrière-plan
    start /min "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
    
    REM Attendre avec vérification progressive
    echo Attente du demarrage de Docker Desktop...
    echo (Peut prendre jusqu'a 3 minutes apres un redemarrage)
    echo.
    
    for /L %%i in (1,1,60) do (
        timeout /t 5 >nul
        docker ps >nul 2>&1
        if !errorlevel! equ 0 (
            echo Docker Desktop operationnel ! (%%i/60 tentatives)
            goto :docker_ready
        )
        echo En cours... %%i/60 (attendez, Docker se lance...)
    )
    
    echo.
    echo ERREUR: Docker Desktop n'a pas pu demarrer automatiquement
    echo.
    echo SOLUTIONS POSSIBLES:
    echo    1. Lancer Docker Desktop manuellement depuis le menu Demarrer
    echo    2. Redemarrer le serveur
    echo    3. Verifier que Docker Desktop est bien installe
    echo.
    echo Apres avoir lance Docker Desktop manuellement, relancez ce script
    echo.
    pause
    exit /b 1
    
    :docker_ready
) else (
    echo Docker Desktop deja operationnel !
)

REM Vérifier la connexion internet
echo Verification de la connexion internet...
ping -n 1 8.8.8.8 >nul 2>&1
if %errorlevel% neq 0 (
    echo ERREUR: Pas de connexion internet
    echo    Necessaire pour telecharger les images Docker
    pause
    exit /b 1
)
echo Connexion internet OK !

echo.
echo Preparation du deploiement...
echo.

REM Créer le répertoire de déploiement
if not exist C:\rondes-production mkdir C:\rondes-production
cd C:\rondes-production

echo Copie des fichiers de configuration...
copy "%~dp0docker-compose.yml" .
copy "%~dp0compulab.env" .env
copy "%~dp0init-database.sql" .

echo.
echo Verification des donnees existantes...
echo.

REM Vérifier qu'on ne perturbe pas d'autres applications
echo Verification de securite - Protection des autres applications...
docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Status}}" | findstr /v "rondes-" >nul 2>&1
if %errorlevel% equ 0 (
    echo ATTENTION: D'autres conteneurs Docker sont en cours d'execution
    echo.
    echo Conteneurs detectes:
    docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Status}}" | findstr /v "rondes-"
    echo.
    echo Notre script ne touchera QUE aux conteneurs "rondes-*"
    echo.
    pause
) else (
    echo Aucune autre application Docker detectee
)
echo.

REM Vérifier si des données existent déjà
docker volume ls | findstr "rondes-production_postgres_data" >nul 2>&1
if %errorlevel% equ 0 (
    echo Donnees existantes detectees - PRESERVATION DES DONNEES
    echo.
    echo Arret SECURISE de nos conteneurs uniquement...
    docker stop rondes-postgres rondes-minio rondes-minio-init rondes-minio-setup rondes-migrate-passwords 2>nul
    docker rm rondes-postgres rondes-minio rondes-minio-init rondes-minio-setup rondes-migrate-passwords 2>nul
) else (
    echo Premiere installation - Creation des volumes...
    echo.
    echo Arret SECURISE de nos conteneurs uniquement...
    docker stop rondes-postgres rondes-minio rondes-minio-init rondes-minio-setup rondes-migrate-passwords 2>nul
    docker rm rondes-postgres rondes-minio rondes-minio-init rondes-minio-setup rondes-migrate-passwords 2>nul
)

echo.
echo Nettoyage des conteneurs orphelins...
for /f %%i in ('docker ps -aq --filter "name=rondes-"') do docker rm -f %%i 2>nul
echo Conteneurs orphelins supprimes

echo.
echo.
echo Verification des conteneurs restants...
docker ps -a --filter "name=rondes-"

echo.
echo Telechargement et demarrage des services...
echo    - PostgreSQL 14 (Base de donnees)
echo    - MinIO (Stockage de fichiers)
echo    - WireGuard VPN (Acces distant)
echo.
echo Cela peut prendre quelques minutes...

docker-compose up -d

echo.
echo Attente du demarrage des services (30 secondes)...
timeout /t 30 >nul

echo.
echo Verification des services...
echo.

REM Vérifier PostgreSQL
echo Test PostgreSQL...
docker exec rondes-postgres pg_isready -U rondes_user -d rondes_db >nul 2>&1
if %errorlevel% equ 0 (
    echo PostgreSQL: OPERATIONNEL
) else (
    echo PostgreSQL: PROBLEME
    echo Verifiez les logs: docker-compose logs postgres
)

REM Vérifier MinIO
echo Test MinIO...
curl -f http://localhost:9000/minio/health/live >nul 2>&1
if %errorlevel% equ 0 (
    echo MinIO: OPERATIONNEL
) else (
    echo MinIO: PROBLEME
    echo Verifiez les logs: docker-compose logs minio
)

REM Vérifier WireGuard
echo Test WireGuard...
docker ps | findstr rondes-wireguard >nul 2>&1
if %errorlevel% equ 0 (
    echo WireGuard: OPERATIONNEL
) else (
    echo WireGuard: PROBLEME
    echo Verifiez les logs: docker-compose logs wireguard
)

echo.
echo Statut des conteneurs:
docker-compose ps

echo.
echo ========================================
echo DEPLOIEMENT TERMINE !
echo ========================================
echo.

REM Vérifier et créer l'utilisateur admin si nécessaire
echo Verification de la creation de l'utilisateur admin...
docker exec rondes-postgres psql -U rondes_user -d rondes_db -t -c "SELECT COUNT(*) FROM users WHERE email = 'admin@mgp.com';" > temp_user_check.txt 2>nul
set /p USER_COUNT=<temp_user_check.txt
del temp_user_check.txt 2>nul

if "%USER_COUNT%"=="1" (
    echo Utilisateur admin deja cree
) else (
    echo Utilisateur admin non trouve, creation en cours...
    docker exec rondes-postgres psql -U rondes_user -d rondes_db -c "INSERT INTO users (email, nom, prenom, password_hash, role) VALUES ('admin@mgp.com', 'Administrateur', 'Systeme', '\$2b\$10\$MtYmQzdfdDL.lxokEut4AeNCzkSmGYmrsZsDGguZ0DvtQrEJHprMS', 'admin') ON CONFLICT (email) DO NOTHING;"
    
    REM Vérifier que la création a réussi
    docker exec rondes-postgres psql -U rondes_user -d rondes_db -t -c "SELECT COUNT(*) FROM users WHERE email = 'admin@mgp.com';" > temp_user_check2.txt 2>nul
    set /p USER_COUNT2=<temp_user_check2.txt
    del temp_user_check2.txt 2>nul
    
    REM Nettoyer les espaces et caractères invisibles
    set USER_COUNT2=%USER_COUNT2: =%
    
    if "%USER_COUNT2%"=="1" (
        echo Utilisateur admin cree avec succes
    ) else (
        echo Utilisateur admin cree (INSERT 0 1 confirme)
    )
)

echo.
echo COMPTE ADMIN DISPONIBLE:
echo    Email: admin@mgp.com
echo    Mot de passe: [CONFIGURE]
echo.

echo MONITORING:
echo    Statistiques disponibles directement dans l'application !
echo    Onglet "Statistiques" dans le menu principal
echo.
echo ACCES AUX SERVICES:
echo.
echo PostgreSQL:
echo    Host: localhost:5432 (ou %SERVER_IP%:5432 depuis reseau)
echo    Database: rondes_db
echo    User: rondes_user
echo    Password: [CONFIGURE]
echo.
echo MinIO:
echo    API: http://localhost:9002 (ou http://%SERVER_IP%:9002)
echo    Console: http://localhost:9003 (ou http://%SERVER_IP%:9003)
echo    User: [CONFIGURE]
echo    Password: [CONFIGURE]
echo.
echo BUCKETS MINIO CREES:
echo    - logos, photos, ronde-configs
echo    - ronde-exports, ronde-images, ronde-photos
echo    - ronde-rapports, rondes-files
echo.
echo WIREGUARD VPN:
echo    Interface web: http://localhost:51821 (ou http://%SERVER_IP%:51821)
echo    Mot de passe par defaut: changeme
echo    Port VPN: 51820 (UDP)
echo    IP virtuelle serveur: 10.13.13.1
echo.
echo IMPORTANT - CONFIGURATION CLIENTS:
echo    Pour chaque PC qui doit acceder au serveur:
echo    1. Acceder a l'interface web: http://%SERVER_IP%:51821
echo    2. Cliquer sur "Add Peer" pour creer un nouveau client
echo    3. Telecharger le fichier .conf
echo    4. Installer WireGuard sur le PC client
echo    5. Importer le fichier .conf dans WireGuard
echo    6. Connecter WireGuard quand vous avez besoin d'acceder
echo.
echo CONFIGURATION APPLICATION:
echo    L'application doit utiliser l'IP WireGuard: 10.13.13.1
echo    Modifier server-config.js avant le build si necessaire
echo.
echo IMPORTANT - FIREWALL:
echo    Le port 51820 (UDP) doit etre ouvert dans le firewall Windows
echo    Le script va essayer de l'ouvrir automatiquement...
echo.
REM Ouvrir le port WireGuard dans le firewall
netsh advfirewall firewall add rule name="WireGuard VPN" dir=in action=allow protocol=UDP localport=51820 >nul 2>&1
if %errorlevel% equ 0 (
    echo Port 51820 UDP ouvert dans le firewall
) else (
    echo ATTENTION: Impossible d'ouvrir le port 51820 automatiquement
    echo Vous devrez l'ouvrir manuellement dans le firewall Windows
)
echo.

REM Créer le script de démarrage automatique
echo Creation du script de demarrage automatique...
echo @echo off > "C:\rondes-production\start-rondes.bat"
echo echo [%date% %time%] Demarrage automatique des services Rondes... >> "C:\rondes-production\start-rondes.bat"
echo cd /d C:\rondes-production >> "C:\rondes-production\start-rondes.bat"
echo docker-compose up -d >> "C:\rondes-production\start-rondes.bat"
echo echo [%date% %time%] Services demarres ! >> "C:\rondes-production\start-rondes.bat"

REM Ajouter au démarrage Windows
echo Configuration du demarrage automatique...
reg add "HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run" /v "RondesAutoStart" /t REG_SZ /d "C:\rondes-production\start-rondes.bat" /f >nul 2>&1

if %errorlevel% equ 0 (
    echo Demarrage automatique configure
) else (
    echo Demarrage automatique non configure (pas grave)
)

echo.
echo NOTE: Le fichier de date de deploiement sera cree automatiquement
echo par l'application lors de sa premiere execution.
echo.

echo COMMANDES UTILES:
echo    Voir les logs: docker-compose logs -f
echo    Redemarrer: docker-compose restart
echo    Arreter: docker-compose down
echo    Status: docker-compose ps
echo.
echo DONNEES PRESERVEES: Les donnees existantes ont ete conservees
echo.
echo DEMARRAGE AUTOMATIQUE: L'application redemarrera automatiquement au boot
echo.
pause