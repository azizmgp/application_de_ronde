@echo off
echo ========================================
echo MISE A JOUR CONFIGURATION POUR WIREGUARD
echo ========================================
echo.

REM Demander l'IP WireGuard du serveur
set /p WIREGUARD_IP="Quelle est l'IP WireGuard du serveur ? (defaut: 10.13.13.1): "
if "%WIREGUARD_IP%"=="" set WIREGUARD_IP=10.13.13.1

echo.
echo Mise a jour de la configuration avec l'IP WireGuard: %WIREGUARD_IP%
echo.

REM Aller à la racine du projet
cd /d "%~dp0.."

REM Mettre à jour avec le script existant
node update-config-ip.js %WIREGUARD_IP%

if %errorlevel% neq 0 (
    echo ERREUR: Impossible de mettre a jour la configuration
    pause
    exit /b 1
)

echo.
echo ========================================
echo CONFIGURATION MISE A JOUR !
echo ========================================
echo.
echo L'application utilisera maintenant l'IP WireGuard: %WIREGUARD_IP%
echo.
echo Prochaines etapes:
echo   1. Rebuild l'application: npm run build
echo   2. Distribuer l'application aux clients
echo   3. Les clients doivent avoir WireGuard connecte avant de lancer l'app
echo.
pause

