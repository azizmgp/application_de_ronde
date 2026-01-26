@echo off
echo ========================================
echo INSTALLATION WIREGUARD VPN
echo Serveur Windows Headless
echo ========================================
echo.

REM Vérifier les privilèges administrateur
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo ERREUR: Ce script doit etre execute en tant qu'administrateur
    echo.
    echo Faites un clic droit sur le script et choisissez "Executer en tant qu'administrateur"
    pause
    exit /b 1
)

echo Vérification de Docker...
docker --version >nul 2>&1
if %errorlevel% neq 0 (
    echo ERREUR: Docker n'est pas installe
    echo Veuillez installer Docker Desktop d'abord
    pause
    exit /b 1
)

echo Docker OK !
echo.

REM Créer le répertoire WireGuard
echo Creation du repertoire WireGuard...
if not exist C:\wireguard-vpn mkdir C:\wireguard-vpn
cd /d C:\wireguard-vpn

echo.
echo Creation du fichier docker-compose.yml...

REM Créer docker-compose.yml pour WireGuard
(
echo version: '3.8'
echo.
echo services:
echo   wireguard:
echo     image: linuxserver/wireguard:latest
echo     container_name: wireguard-vpn
echo     cap_add:
echo       - NET_ADMIN
echo       - SYS_MODULE
echo     environment:
echo       - PUID=1000
echo       - PGID=1000
echo       - TZ=Europe/Paris
echo       - SERVERURL=auto
echo       - SERVERPORT=51820
echo       - PEERS=5
echo       - PEERDNS=auto
echo       - INTERNAL_SUBNET=10.13.13.0
echo       - ALLOWEDIPS=0.0.0.0/0
echo     volumes:
echo       - ./wireguard-config:/config
echo       - /lib/modules:/lib/modules:ro
echo     ports:
echo       - "51820:51820/udp"
echo     sysctls:
echo       - net.ipv4.conf.all.src_valid_mark=1
echo     restart: unless-stopped
) > docker-compose.yml

echo docker-compose.yml cree !
echo.

REM Demander le nombre de clients
set /p NUM_PEERS="Combien de clients VPN souhaitez-vous creer ? (defaut: 5): "
if "%NUM_PEERS%"=="" set NUM_PEERS=5

REM Modifier le nombre de PEERS dans docker-compose.yml
powershell -Command "(Get-Content docker-compose.yml) -replace 'PEERS=5', 'PEERS=%NUM_PEERS%' | Set-Content docker-compose.yml"

echo.
echo Configuration du firewall Windows...
echo Ouverture du port UDP 51820...

REM Ouvrir le port dans le firewall
netsh advfirewall firewall add rule name="WireGuard VPN" dir=in action=allow protocol=UDP localport=51820 >nul 2>&1
if %errorlevel% equ 0 (
    echo Port UDP 51820 ouvert dans le firewall
) else (
    echo Attention: Impossible d'ouvrir le port automatiquement
    echo Vous devrez l'ouvrir manuellement dans le firewall Windows
)

echo.
echo Demarrage de WireGuard...
echo Cela peut prendre quelques minutes (telechargement de l'image)...
echo.

docker-compose up -d

if %errorlevel% neq 0 (
    echo ERREUR: Impossible de demarrer WireGuard
    echo Verifiez les logs: docker logs wireguard-vpn
    pause
    exit /b 1
)

echo.
echo Attente du demarrage complet (30 secondes)...
timeout /t 30 >nul

echo.
echo Verification de WireGuard...
docker ps | findstr wireguard >nul 2>&1
if %errorlevel% equ 0 (
    echo WireGuard est operationnel !
) else (
    echo ATTENTION: WireGuard ne semble pas demarrer
    echo Verifiez les logs: docker logs wireguard-vpn
)

echo.
echo ========================================
echo INSTALLATION TERMINEE !
echo ========================================
echo.
echo Les configurations clients sont dans:
echo   C:\wireguard-vpn\wireguard-config\peer1\
echo   C:\wireguard-vpn\wireguard-config\peer2\
echo   etc.
echo.
echo Pour afficher une configuration client:
echo   type C:\wireguard-vpn\wireguard-config\peer1\peer1.conf
echo.
echo IMPORTANT:
echo   1. Copiez les fichiers .conf sur vos clients
echo   2. Installez WireGuard sur vos clients Windows/Mobile
echo   3. Importez le fichier .conf dans WireGuard
echo   4. Activez la connexion VPN
echo.
echo L'IP du serveur WireGuard sera: 10.13.13.1
echo Utilisez cette IP dans votre configuration d'application !
echo.
echo Commandes utiles:
echo   - Voir les logs: docker logs wireguard-vpn
echo   - Voir les clients connectes: docker exec wireguard-vpn wg show
echo   - Redemarrer: docker-compose restart
echo   - Arreter: docker-compose down
echo.
pause

