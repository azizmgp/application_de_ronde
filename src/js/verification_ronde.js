const { ipcRenderer } = require('electron');

// Nouvelle logique : tout à partir des vérifications présentes

// 1. Fonctions utilitaires (copiées depuis la version précédente)

// Palette générique pour statuts dynamiques
const synthesePalette = [
  { bg: "#e0f7fa", txt: "#00796b", icon: "●" },
  { bg: "#e3eafc", txt: "#1e40af", icon: "■" },
  { bg: "#ffe0e0", txt: "#b71c1c", icon: "◆" },
  { bg: "#fff3cd", txt: "#856404", icon: "▲" },
  { bg: "#e0e0e0", txt: "#888",   icon: "⬤" },
  { bg: "#f3e5f5", txt: "#6a1b9a", icon: "★" }
];
const syntheseStatutMap = {};
let synthesePaletteIdx = 0;

function getSyntheseStyle(statut) {
  if (!syntheseStatutMap[statut]) {
    syntheseStatutMap[statut] = synthesePalette[synthesePaletteIdx % synthesePalette.length];
    synthesePaletteIdx++;
  }
  return syntheseStatutMap[statut];
}

function generateSynthese(rondeId, etapesData, verificationsData) {
    console.log('🎨 Génération de la synthèse...');
    // Calcul des statistiques globales
    const stats = calculateStats(rondeId, etapesData, verificationsData);
    console.log('📊 Statistiques calculées:', stats);
    // Mise à jour de la sidebar
    updateSidebar(etapesData, stats, verificationsData);
    // Génération des cartes d'étapes
    generateEtapesSummary(rondeId, etapesData, verificationsData, stats);
}

function calculateStats(rondeId, etapesData, verificationsData) {
    let totalVerifications = 0;
    let completedVerifications = 0;
    let skippedVerifications = 0;
    let problemVerifications = 0;
    etapesData.forEach(etape => {
        const etapeVerifs = verificationsData[etape.numero] || {};
        Object.keys(etapeVerifs).forEach(verifKey => {
            totalVerifications++;
            const data = etapeVerifs[verifKey];
            if (data.status === 'completed') {
                completedVerifications++;
            } else if (data.status === 'Skip') {
                skippedVerifications++;
            }
            // Vérifier s'il y a des problèmes
            if (data.dynamicAnswers) {
                Object.values(data.dynamicAnswers).forEach(answer => {
                    if (answer.valeur === 'problem' || answer.valeur === 'Problème') {
                        problemVerifications++;
                    }
                });
            }
        });
    });
    return {
        totalVerifications,
        completedVerifications,
        skippedVerifications,
        problemVerifications,
        progressPercent: totalVerifications > 0 ? Math.round(((completedVerifications + skippedVerifications) / totalVerifications) * 100) : 100
    };
}

/**
 * Calcule la progression globale de la ronde (en %)
 * Prend en compte toutes les vérifications de toutes les étapes
 * completed ou skipped = fait
 * À harmoniser avec etape.js et verification.js
 */
function calculateProgression(etapesData, verificationsData) {
    let totalVerifs = 0;
    let completedVerifs = 0;
    etapesData.forEach(etape => {
        const etapeVerifs = verificationsData[etape.numero] || {};
        totalVerifs += Object.keys(etapeVerifs).length;
        completedVerifs += Object.values(etapeVerifs).filter(v => v.status === 'completed' || v.status === 'skipped' || v.status === 'Skip').length;
    });
    return totalVerifs > 0 ? Math.round((completedVerifs / totalVerifs) * 100) : 0;
}

function updateSidebar(etapesData, stats, verificationsData) {
    console.log('📋 Mise à jour de la sidebar...');
    // Progress bar
    const progressFill = document.querySelector('.progress-fill');
    const progressPercentage = document.getElementById('progressPercentage');
    const progressPercent = calculateProgression(etapesData, verificationsData);
    if (progressFill) {
        progressFill.style.width = progressPercent + '%';
        progressFill.style.backgroundColor = progressPercent === 100 ? '#27ae60' : '#2563eb';
    }
    // Calculer le nombre total de vérifications et celles terminées
    let totalVerifs = 0;
    let completedVerifs = 0;
    etapesData.forEach(etape => {
        const etapeVerifs = verificationsData[etape.numero] || {};
        totalVerifs += Object.keys(etapeVerifs).length;
        completedVerifs += Object.values(etapeVerifs).filter(v => v.status === 'completed' || v.status === 'skipped' || v.status === 'Skip').length;
    });
    
    if (progressPercentage) {
        progressPercentage.textContent = `${completedVerifs}/${totalVerifs} vérifications (${progressPercent}%)`;
    }
    
    // Steps list
    const stepsList = document.getElementById('steps-list');
    if (!stepsList) return;
    stepsList.innerHTML = '';
    
    etapesData.forEach(etape => {
        // Calcul dynamique du nombre de vérifications et réalisées
        const etapeVerifs = verificationsData ? (verificationsData[etape.numero] || {}) : {};
        const verifKeys = Object.keys(etapeVerifs);
        const totalVerifs = verifKeys.length;
        let doneVerifs = 0;
        let skippedVerifs = 0;
        
        verifKeys.forEach(verifKey => {
            const data = etapeVerifs[verifKey];
            if (data && (data.status === 'completed' || data.status === 'skipped' || data.status === 'Skip')) {
                doneVerifs++;
            }
            if (data && (data.status === 'skipped' || data.status === 'Skip')) {
                skippedVerifs++;
            }
        });
        
        // Création de la carte
        const stepCard = document.createElement('div');
        stepCard.className = 'step-card';
        
        let statusIcon = '✓';
        let statusColor = '#4CAF50';
        
        if (totalVerifs === 0) {
            statusIcon = '⊘';
            statusColor = '#9E9E9E';
        } else if (doneVerifs === 0) {
            statusIcon = '⊘';
            statusColor = '#9E9E9E';
        } else if (skippedVerifs === totalVerifs && totalVerifs > 0) {
            // Toutes les vérifications sont skipées
            statusIcon = '⏭';
            statusColor = '#FF9800';
        } else if (skippedVerifs > 0 && skippedVerifs === doneVerifs) {
            // Toutes les vérifications terminées sont en fait skipées
            statusIcon = '⏭';
            statusColor = '#FF9800';
        } else if (skippedVerifs > 0) {
            // Certaines vérifications sont skipées mais pas toutes
            statusIcon = '✓';
            statusColor = '#4CAF50';
        }
        
        // DEBUG : Afficher les détails pour chaque étape
        console.log(`[DEBUG RAPPORT] Étape ${etape.numero}: totalVerifs=${totalVerifs}, doneVerifs=${doneVerifs}, skippedVerifs=${skippedVerifs}, statusIcon=${statusIcon}, statusColor=${statusColor}`);
        
        stepCard.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;">
                <div>${etape.titre || `Étape ${etape.numero}`}</div>
                <div style="color:${statusColor};font-weight:bold;">${statusIcon}</div>
            </div>
            <div style="font-size:12px;color:#666;">
                ${doneVerifs}/${totalVerifs} vérifications
                ${skippedVerifs > 0 ? `(${skippedVerifs} ignorée${skippedVerifs > 1 ? 's' : ''})` : ''}
            </div>
        `;
        
        stepsList.appendChild(stepCard);
    });
}

// Fonction pour générer le rapport formaté selon l'image de référence
function generateEtapesSummary(rondeId, etapesData, verificationsData, stats) {
    console.log('📋 Génération du rapport au format standardisé...');
    const etapesList = document.getElementById('etapes-list');
    if (!etapesList) return;
    etapesList.innerHTML = '';
    
    // Initialiser les compteurs pour les statistiques
    let totalEtapes = etapesData.length;
    let etapesTerminees = 0;
    let etapesIgnorees = 0;
    let verificationsOk = 0;
    let verificationsKo = 0;
    let verificationsIgnorees = 0;
    
    if (etapesData.length === 0) {
        etapesList.innerHTML = `<div style="padding: 20px; text-align: center; color: #777;">
            Aucune donnée d'étape trouvée pour cette ronde.
        </div>`;
        return;
    }

    etapesData.forEach((etape, etapeIndex) => {
        const etapeVerifs = verificationsData[etape.numero] || {};
        const verifKeys = Object.keys(etapeVerifs);
        
        // Déterminer le statut de l'étape
        let etapeStatus = 'completed';
        let etapeStatusText = '✓ Terminée';
        
        if (verifKeys.length === 0) {
            etapeStatus = 'skipped';
            etapeStatusText = '⊘ Ignorée';
            etapesIgnorees++;
        } else {
            let allSkipped = true;
            let hasProblems = false;
            
            verifKeys.forEach(verifKey => {
                const data = etapeVerifs[verifKey];
                if (data.status !== 'Skip') {
                    allSkipped = false;
                }
                if (data.dynamicAnswers) {
                    Object.values(data.dynamicAnswers).forEach(answer => {
                        if (answer.valeur === 'problem' || answer.valeur === 'Problème' || answer.valeur === 'KO') {
                            hasProblems = true;
                        }
                    });
                }
            });
            
            if (allSkipped) {
                etapeStatus = 'skipped';
                etapeStatusText = '⊘ Ignorée';
                etapesIgnorees++;
            } else if (hasProblems) {
                etapeStatus = 'failed';
                etapeStatusText = '⚠ Échec';
            } else {
                etapesTerminees++;
            }
        }
        
        // Créer l'élément HTML de l'étape avec le format exact de l'image de référence
        const etapeElement = document.createElement('div');
        etapeElement.className = 'etape-section';
        
        let etapeTitle = etape.titre || `Étape ${etape.numero}`;
        
        etapeElement.innerHTML = `
            <div class="etape-header ${etapeStatus}">
                <div>
                    ÉTAPE ${etapeIndex + 1} - ${etapeTitle}
                </div>
                <div>${etapeStatusText}</div>
            </div>
            <div class="etape-content">
                <!-- Les vérifications seront insérées ici -->
            </div>
        `;
        
        const etapeContent = etapeElement.querySelector('.etape-content');
        
        // Ajouter les vérifications de cette étape
        verifKeys.forEach(verifKey => {
            const data = etapeVerifs[verifKey];
            
            // Déterminer le statut de la vérification
            let verifStatus = 'completed';
            let verifStatusText = '✓ Terminée';
            
            if (data.status === 'Skip') {
                verifStatus = 'skipped';
                verifStatusText = '⊘ Ignorée';
                verificationsIgnorees++;
            } else {
                let hasProblems = false;
                if (data.dynamicAnswers) {
                    Object.values(data.dynamicAnswers).forEach(answer => {
                        if (answer.valeur === 'problem' || answer.valeur === 'Problème' || answer.valeur === 'KO') {
                            hasProblems = true;
                        }
                    });
                }
                
                if (hasProblems) {
                    verifStatus = 'failed';
                    verifStatusText = '⚠ Problème';
                    verificationsKo++;
                } else {
                    verificationsOk++;
                }
            }
            
            const verifElement = document.createElement('div');
            verifElement.className = 'verification-item';
            
            // Titre de la vérification et l'heure 
            const verificationTitle = data.titre || 'Contrôle';
            const verificationHeureHTML = data.heure ? `<div class="verification-heure">${data.heure}</div>` : '';
            
            verifElement.innerHTML = `
                <div class="verification-header">
                    <div class="verification-title">Vérification ${verifKey} - ${verificationTitle}</div>
                    <div class="verification-status status-${verifStatus}">${verifStatusText}</div>
                </div>
                ${verificationHeureHTML}
            `;
            
            // Ajouter les observations si présentes
            if (data.observations && data.observations.trim()) {
                verifElement.innerHTML += `
                    <div class="observation-box">
                        ${data.observations}
                    </div>
                `;
            }
            
            // Ajouter les photos si présentes avec une meilleure gestion pour plusieurs photos
            if (data.photos && data.photos.length > 0) {
                let photosHTML = '<div class="verification-photos">';
                
                // Afficher toutes les photos du tableau
                data.photos.forEach(photoUrl => {
                    photosHTML += `<img src="${photoUrl}" alt="Photo de la vérification" class="verification-photo">`;
                });
                
                photosHTML += '</div>';
                verifElement.innerHTML += photosHTML;
            }
            // Rétrocompatibilité : si photo existe mais pas photos
            else if (data.photo) {
                let photosHTML = '<div class="verification-photos">';
                
                if (typeof data.photo === 'string') {
                    photosHTML += `<img src="${data.photo}" alt="Photo de la vérification" class="verification-photo">`;
                } else if (Array.isArray(data.photo)) {
                    data.photo.forEach(photoUrl => {
                        photosHTML += `<img src="${photoUrl}" alt="Photo de la vérification" class="verification-photo">`;
                    });
                }
                
                photosHTML += '</div>';
                verifElement.innerHTML += photosHTML;
            }
            
            etapeContent.appendChild(verifElement);
        });
        
        etapesList.appendChild(etapeElement);
    });
    
    // Mise à jour des statistiques avec les données réelles calculées
    document.getElementById('etapes-terminees').textContent = `${etapesTerminees}/${totalEtapes}`;
    document.getElementById('etapes-ignorees').textContent = etapesIgnorees;
    document.getElementById('verifications-ok').textContent = verificationsOk;
    document.getElementById('verifications-ko').textContent = verificationsKo;
    document.getElementById('verifications-ignorees').textContent = verificationsIgnorees;
    
    // Calculer le taux de réussite réel
    const totalVerifications = verificationsOk + verificationsKo;
    const tauxReussite = totalVerifications === 0 ? 0 : Math.round((verificationsOk / totalVerifications) * 100);
    document.getElementById('taux-reussite').textContent = `${tauxReussite}%`;
    
    // Mise à jour de la barre de progression
    const progressFill = document.querySelector('.progress-fill');
    const progressPercent = stats.progressPercent || 0;
    if (progressFill) {
        progressFill.style.width = `${progressPercent}%`;
    }
    
    // Mise à jour du texte de progression
    const progressPercentageElement = document.getElementById('progressPercentage');
    if (progressPercentageElement) {
        let statusText = 'Ronde en cours';
        if (progressPercent === 100) {
            statusText = 'Ronde terminée';
        }
        progressPercentageElement.textContent = `${progressPercent}% - ${statusText}`;
    }
}

function exportRapport(rondeId, etapesData, verificationsData) {
    // Récupérer les informations de la ronde
    const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
    const ronde = rondes.find(r => r.id === rondeId);
    
    // Créer le contenu HTML du rapport
    const rapportHTML = `
        <!DOCTYPE html>
        <html lang="fr">
        <head>
            <meta charset="UTF-8">
            <title>Rapport de ronde - ${rondeId}</title>
            <style>
                /* Augmentation des marges latérales du rapport */
                body { font-family: Arial, sans-serif; margin: 60px 70px; }
                .header { text-align: center; margin-bottom: 30px; }
                .info-block { margin-bottom: 20px; }
                .info-title { font-weight: bold; color: #2c3e50; }
                .etape { margin: 20px 0; padding: 15px; border: 1px solid #ddd; border-radius: 5px; }
                .verification { margin: 10px 0; padding: 10px; background: #f8f9fa; }
                .status { font-weight: bold; }
                .status-completed { color: #27ae60; }
                .status-skipped { color: #f39c12; }
                .status-problem { color: #e74c3c; }
                .mesures { margin-top: 5px; color: #7f8c8d; }
                .photo-verif { margin-top: 8px; max-width: 180px; border-radius: 8px; border: 1px solid #bbb; display: block; }
                .footer { margin-top: 30px; text-align: center; font-size: 0.9em; color: #7f8c8d; }
                .photos-grid {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 8px;
                    margin-top: 10px;
                }
                .photo-verif {
                    max-width: 180px;
                    max-height: 120px;
                    border-radius: 4px;
                    border: 1px solid #ddd;
                    object-fit: cover;
                }
                @media print {
                    .photo-verif {
                        max-width: 120px;
                        max-height: 90px;
                    }
                }
            </style>
        </head>
        <body>
            <div class="header">
                <h1>Rapport de ronde</h1>
                <p>ID: ${rondeId}</p>
                <p>Date: ${ronde?.dateDebut ? new Date(ronde.dateDebut).toLocaleString('fr-FR', { 
                    day: '2-digit', month: '2-digit', year: 'numeric', 
                    hour: '2-digit', minute: '2-digit', // timeZone supprimé pour utiliser l'heure locale 
                }) : '-'}</p>
            </div>

            <div class="info-block">
                <h2>Informations générales</h2>
                <p><span class="info-title">Opérateur:</span> ${ronde?.agent || '-'}</p>
                <p><span class="info-title">Site:</span> ${ronde?.site || '-'}</p>
                <p><span class="info-title">Heure de début:</span> ${ronde?.heureDebut || '-'}</p>
                <p><span class="info-title">Heure de fin:</span> ${ronde?.heureFin || '-'}</p>
            </div>

            <div class="etapes">
                <h2>Détail des étapes</h2>
                ${etapesData.map(etape => {
                    const etapeVerifs = verificationsData[etape.numero] || {};
                    return `
                        <div class="etape">
                            <h3>Étape ${etape.numero}</h3>
                            ${Object.entries(etapeVerifs).map(([verifNum, data]) => {
                                let statusClass = '';
                                let statusText = '';
                                if (data.status === 'completed') {
                                    statusClass = 'status-completed';
                                    statusText = 'Terminée';
                                } else if (data.status === 'Skip') {
                                    statusClass = 'status-skipped';
                                    statusText = 'Sautée';
                                }
                                
                                let mesuresHTML = '';
                                if (data.dynamicAnswers) {
                                    const mesures = Object.entries(data.dynamicAnswers)
                                        .filter(([_, ans]) => ans.type === 'mesure')
                                        .map(([key, ans]) => {
                                            const unite = ans.unite ? ` ${ans.unite}` : '';
                                            return `${ans.valeur}${unite}`;
                                        });
                                    if (mesures.length > 0) {
                                        mesuresHTML = `<div class="mesures">Mesures: ${mesures.join(', ')}</div>`;
                                    }
                                }

                                // Ajout de la photo si présente
                                let photoHTML = '';
                                if (data.photo) {
                                    photoHTML = `<img src="${data.photo}" alt="Photo de la vérification" class="photo-verif" />`;
                                }

                                // Gestion améliorée des photos multiples
                                let photosHTML = '';
                                
                                // Vérifier si nous avons des photos à afficher
                                if (data.photos && data.photos.length > 0) {
                                    photosHTML = '<div class="photos-grid">';
                                    
                                    // Afficher toutes les photos du tableau
                                    data.photos.forEach(photoUrl => {
                                        photosHTML += `<img src="${photoUrl}" alt="Photo de vérification" class="photo-verif">`;
                                    });
                                    
                                    photosHTML += '</div>';
                                }
                                // Rétrocompatibilité
                                else if (data.photo) {
                                    photosHTML = '<div class="photos-grid">';
                                    
                                    if (typeof data.photo === 'string') {
                                        photosHTML += `<img src="${data.photo}" alt="Photo de vérification" class="photo-verif">`;
                                    } else if (Array.isArray(data.photo)) {
                                        data.photo.forEach(photoUrl => {
                                            photosHTML += `<img src="${photoUrl}" alt="Photo de vérification" class="photo-verif">`;
                                        });
                                    }
                                    
                                    photosHTML += '</div>';
                                }

                                return `
                                    <div class="verification">
                                        <p><span class="status ${statusClass}">Vérification ${parseInt(verifNum) + 1}: ${statusText}</span></p>
                                        <p>Heure: ${data.heure || '-'}</p>
                                        ${mesuresHTML}
                                        ${photosHTML}
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    `;
                }).join('')}
            </div>

            <div class="footer">
                <p>Rapport généré le ${new Date().toLocaleString('fr-FR', { // timeZone supprimé pour utiliser l'heure locale })}</p>
            </div>
        </body>
        </html>
    `;

    // Sauvegarder le rapport dans le localStorage
    const rapports = JSON.parse(localStorage.getItem('rapports') || '[]');
    rapports.push({
        id: rondeId,
        date: (() => {
            const now = new Date();
            const localDate = now.toLocaleDateString('en-CA', { // timeZone supprimé pour utiliser l'heure locale });
            const localTime = now.toLocaleTimeString('en-GB', { 
                hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
                // timeZone supprimé pour utiliser l'heure locale 
            });
            return `${localDate}T${localTime}`;
        })(),
        titre: `Rapport de ronde ${rondeId}`,
        contenu: rapportHTML
    });
    localStorage.setItem('rapports', JSON.stringify(rapports));

    // Notification de succès
    showNotification('Rapport généré avec succès !', 'success');

    // Rediriger vers la page des rapports
    window.location.href = 'rapports.html';
}

function showNotification(message, type = 'success') {
    const notification = document.createElement('div');
    notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        padding: 12px 20px;
        background: ${type === 'success' ? '#22c55e' : '#ef4444'};
        color: white;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
        z-index: 10000;
        font-weight: 600;
        animation: slideIn 0.3s ease;
    `;
    notification.textContent = message;
    document.body.appendChild(notification);
    // Style d'animation
    const style = document.createElement('style');
    style.textContent = `
        @keyframes slideIn {
            from { transform: translateX(100%); opacity: 0; }
            to { transform: translateX(0); opacity: 1; }
        }
    `;
    document.head.appendChild(style);
    // Supprimer après 3 secondes
    setTimeout(() => {
        notification.remove();
        style.remove();
    }, 3000);
}

document.addEventListener('DOMContentLoaded', async () => {
    console.log('🎯 Synthèse auto à partir des vérifications locales...');

    // Gestion du bouton retour
    const backBtn = document.getElementById('backBtn');
    if (backBtn) {
        backBtn.addEventListener('click', function(e) {
            e.preventDefault();
            window.history.back();
        });
    }

    // 1. Récupérer toutes les clés de vérification
    const allKeys = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key.startsWith('verification-ronde_')) {
            allKeys.push(key);
        }
    }
    if (allKeys.length === 0) {
        document.getElementById('etapes-list').innerHTML = `<div style="padding: 20px; text-align: center; color: #ef4444;">Aucune vérification trouvée dans le stockage local.</div>`;
        return;
    }

    // 2. Trouver l'ID de ronde la plus récente (timestamp le plus élevé)
    const rondeIds = allKeys.map(key => key.match(/verification-ronde_(\d+)-/)?.[1]).filter(Boolean);
    if (rondeIds.length === 0) {
        document.getElementById('etapes-list').innerHTML = `<div style="padding: 20px; text-align: center; color: #ef4444;">Aucun ID de ronde trouvé dans les vérifications.</div>`;
        return;
    }
    const mostRecentRondeId = rondeIds.sort((a, b) => parseInt(b) - parseInt(a))[0];
    console.log('🆕 ID de la ronde la plus récente trouvée :', mostRecentRondeId);

    // 3. Récupérer toutes les vérifications de cette ronde
    const verificationsData = {};
    let allVerifObjs = [];
    allKeys.forEach(key => {
        if (key.includes(`ronde_${mostRecentRondeId}`)) {
            const match = key.match(/verification-ronde_\d+-(\d+)-(\d+)/);
            if (match) {
                const etapeNum = parseInt(match[1]);
                const verifNum = parseInt(match[2]);
                try {
                    const data = JSON.parse(localStorage.getItem(key));
                    
                    // Normaliser le format des photos pour s'assurer qu'elles sont toujours dans un tableau
                    if (!data.photos) {
                        data.photos = [];
                        
                        // Conversion d'une photo unique en tableau
                        if (data.photo) {
                            if (typeof data.photo === 'string') {
                                data.photos.push(data.photo);
                            } 
                            // Si c'est déjà un tableau, on le copie
                            else if (Array.isArray(data.photo)) {
                                data.photos = [...data.photo];
                            }
                        }
                    }
                    
                    // Assurer que photos est toujours un tableau
                    if (!Array.isArray(data.photos)) {
                        data.photos = [];
                    }
                    
                    if (!verificationsData[etapeNum]) verificationsData[etapeNum] = {};
                    verificationsData[etapeNum][verifNum] = data;
                    allVerifObjs.push(data);
                } catch (e) {
                    console.error('Erreur parsing vérification:', key, e);
                }
            }
        }
    });
    console.log('📋 Toutes les vérifications de la ronde la plus récente :', verificationsData);

    // 4. Reconstituer les infos de la ronde à partir des vérifications (on prend la première qui a les infos)
    let infoRonde = {};
    for (const v of allVerifObjs) {
        if (v.rondeInfo) {
            infoRonde = v.rondeInfo;
            break;
        }
        // fallback : on prend les champs principaux si présents
        if (v.dateDebut || v.heureDebut || v.agent || v.site) {
            infoRonde = {
                dateDebut: v.dateDebut,
                heureDebut: v.heureDebut,
                heureFin: v.heureFin,
                agent: v.agent,
                site: v.site
            };
            break;
        }
    }
    // fallback ultime : on prend la date de la première vérif
    if (!infoRonde.dateDebut && allVerifObjs.length > 0) {
        infoRonde.dateDebut = allVerifObjs[0].date || new Date().toLocaleString('fr-FR', { // timeZone supprimé pour utiliser l'heure locale });
    }

    // 5. Générer la synthèse
    // Ajout ID de la ronde
    infoRonde.id = mostRecentRondeId || infoRonde.id || infoRonde.rondeId || '-';
    // Aller chercher l'idLisible dans la liste des rondes si possible
    let rondesList = JSON.parse(localStorage.getItem('rondes') || '[]');
    let rondeObj = rondesList.find(r => r.id === `ronde_${mostRecentRondeId}` || r.id === mostRecentRondeId);
    if (rondeObj && rondeObj.idLisible) {
        infoRonde.idLisible = rondeObj.idLisible;
    }
    // Heure début/fin depuis localStorage si manquant
    if (!infoRonde.heureDebut) {
        infoRonde.heureDebut = localStorage.getItem('rondeHeureDebut') || '-';
    }
    if (!infoRonde.heureFin) {
        infoRonde.heureFin = localStorage.getItem('rondeHeureFin') || '-';
    }
    // Opérateur depuis localStorage si manquant
    if (!infoRonde.agent && !infoRonde.operateur) {
        infoRonde.agent = localStorage.getItem('rondeOperateur') || '-';
    }
    updateRondeInfoSynthese(infoRonde);
    const etapesData = Object.keys(verificationsData).map(numero => ({
        numero: parseInt(numero),
        titre: `Étape ${numero}`
    })).sort((a, b) => a.numero - b.numero);
    generateSynthese(mostRecentRondeId, etapesData, verificationsData);

    // Ajouter l'écouteur d'événement pour le bouton d'export
    const exportBtn = document.getElementById('exportBtn');
    if (exportBtn) {
        exportBtn.addEventListener('click', () => {
            exportRapport(mostRecentRondeId, etapesData, verificationsData);
        });
    }

    // Titre du rapport
    const titreElement = document.getElementById('rapport-header-title');
    if (titreElement) {
        titreElement.textContent = 'Rapport de la ronde';
    }
    // Référence
    const refElement = document.getElementById('ronde-ref');
    if (refElement) {
        refElement.textContent = infoRonde.idLisible || `#RND-${mostRecentRondeId}`;
    }
    // Date d'émission
    const dateEmissionElement = document.getElementById('ronde-date-emission');
    if (dateEmissionElement) {
        const now = new Date();
        dateEmissionElement.textContent = `Généré le ${now.toLocaleString('fr-FR', { 
            day: '2-digit', month: '2-digit', year: 'numeric', 
            hour: '2-digit', minute: '2-digit', // timeZone supprimé pour utiliser l'heure locale, hour12: false 
        })}`;
    }

    // Type de ronde
    const typeElement = document.getElementById('ronde-type');
    if (typeElement) {
        let typeRonde = infoRonde.type;
        if (!typeRonde) {
            let rondesList = JSON.parse(localStorage.getItem('rondes') || '[]');
            let rondeObj = rondesList.find(r => r.id === infoRonde.id || r.id === `ronde_${infoRonde.id}`);
            if (rondeObj && (rondeObj.type || rondeObj.label)) {
                typeRonde = rondeObj.type || rondeObj.label;
            }
        }
        if (!typeRonde && localStorage.getItem('rondeActuelleType')) {
            const typeObj = JSON.parse(localStorage.getItem('rondeActuelleType'));
            typeRonde = typeObj.name || typeObj.label || '';
        }
        if (typeElement) {
            typeElement.textContent = typeRonde ? `• ${typeRonde}` : '';
        }
    }
});

function updateRondeInfoSynthese(ronde) {
    // ID de la ronde
    const idElement = document.getElementById('ronde-id');
    if (idElement) {
        // Aller chercher l'idLisible dans la liste des rondes si possible
        let rondesList = JSON.parse(localStorage.getItem('rondes') || '[]');
        let rondeObj = rondesList.find(r => r.id === ronde.id || r.id === `ronde_${ronde.id}`);
        let idLisible = ronde.idLisible || (rondeObj && rondeObj.idLisible) || localStorage.getItem('rondeActuelleIdLisible');
        if (idLisible) {
            idElement.textContent = idLisible;
        } else {
            // Fallback : ancien format
            let idAffiche = '-';
            if (ronde.id) {
                const idStr = String(ronde.id);
                if (/^\d+$/.test(idStr)) {
                    idAffiche = 'R-' + idStr.slice(-4);
                } else {
                    const lettre = idStr.replace(/[^A-Za-z]/g, '').charAt(0) || 'R';
                    const num = idStr.replace(/\D/g, '').slice(-3);
                    idAffiche = lettre.toUpperCase() + '-' + num;
                }
            }
            idElement.textContent = idAffiche;
        }
    }
    // Date
    const dateElement = document.getElementById('ronde-date');
    if (dateElement) {
        dateElement.textContent = ronde.dateDebut || ronde.date || '-';
    }
    // Heure (affichage principal)
    const heureElement = document.getElementById('ronde-heure');
    if (heureElement) {
        heureElement.textContent = ronde.heureDebut || '-';
    }
    // Durée
    const dureeElement = document.getElementById('ronde-duree');
    if (dureeElement && ronde.heureDebut && ronde.heureFin) {
        const [h1, m1] = ronde.heureDebut.split(':').map(Number);
        const [h2, m2] = ronde.heureFin.split(':').map(Number);
        if (!isNaN(h1) && !isNaN(m1) && !isNaN(h2) && !isNaN(m2)) {
            let min1 = h1 * 60 + m1;
            let min2 = h2 * 60 + m2;
            if (min2 >= min1) {
                const diff = min2 - min1;
                const h = Math.floor(diff / 60);
                const m = diff % 60;
                dureeElement.textContent = (h > 0 ? h + 'h ' : '') + (m > 0 ? m + 'min' : (h === 0 ? '0min' : ''));
            } else {
                dureeElement.textContent = '-';
            }
        } else {
            dureeElement.textContent = '-';
        }
    } else if (dureeElement) {
        dureeElement.textContent = '-';
    }
    // Opérateur
    const operateurElement = document.getElementById('ronde-operateur');
    if (operateurElement) {
        const operateur = ronde.agent || ronde.operateur || '-';
        operateurElement.textContent = operateur;
    }
    // Site
    const siteElement = document.getElementById('ronde-site');
    if (siteElement) {
        siteElement.textContent = ronde.site || localStorage.getItem('rondeSite') || '-';
    }
}

// Section de gestion de photos multiples pour une vérification
let currentVerificationPhotos = [];

// Fonction pour ajouter une photo à la vérification courante
function addPhotoToVerification(photoPath) {
    if (!photoPath) return;
    
    // Ajouter la photo au tableau des photos
    currentVerificationPhotos.push(photoPath);
    
    // Afficher la nouvelle photo dans la galerie
    updatePhotosGallery();
    
    // Sauvegarder les photos dans la vérification
    savePhotosToCurrent();
}

// Fonction pour supprimer une photo de la vérification courante
function removePhotoFromVerification(index) {
    if (index >= 0 && index < currentVerificationPhotos.length) {
        currentVerificationPhotos.splice(index, 1);
        updatePhotosGallery();
        savePhotosToCurrent();
    }
}

// Mettre à jour la galerie de photos
function updatePhotosGallery() {
    const galleryContainer = document.getElementById('photos-gallery');
    if (!galleryContainer) return;
    
    // Vider la galerie
    galleryContainer.innerHTML = '';
    
    // Ajouter chaque photo avec un bouton de suppression
    currentVerificationPhotos.forEach((photoPath, index) => {
        const photoContainer = document.createElement('div');
        photoContainer.className = 'photo-container';
        
        const img = document.createElement('img');
        img.src = photoPath;
        img.className = 'verification-photo';
        img.alt = `Photo ${index + 1}`;
        
        const removeBtn = document.createElement('button');
        removeBtn.className = 'photo-remove-btn';
        removeBtn.innerHTML = '&times;';
        removeBtn.onclick = () => removePhotoFromVerification(index);
        
        photoContainer.appendChild(img);
        photoContainer.appendChild(removeBtn);
        galleryContainer.appendChild(photoContainer);
    });
    
    // Ajouter un bouton pour ajouter une nouvelle photo
    const addBtn = document.createElement('button');
    addBtn.className = 'photo-add-btn';
    addBtn.innerHTML = '<i class="fas fa-plus"></i> Ajouter une photo';
    addBtn.onclick = () => document.getElementById('photo-input').click();
    galleryContainer.appendChild(addBtn);
}

// Sauvegarder les photos dans la vérification courante
function savePhotosToCurrent() {
    if (!currentVerification) return;
    
    // Sauvegarder les photos dans l'objet de vérification
    currentVerification.photos = [...currentVerificationPhotos];
    
    // Mettre à jour localStorage
    localStorage.setItem(`verification-${currentVerificationId}`, JSON.stringify(currentVerification));
}

// Charger les photos lors du chargement d'une vérification
function loadVerificationPhotos() {
    if (!currentVerification) return;
    
    // Initialiser le tableau des photos
    currentVerificationPhotos = [];
    
    // Charger les photos existantes
    if (currentVerification.photos && Array.isArray(currentVerification.photos)) {
        currentVerificationPhotos = [...currentVerification.photos];
    } 
    // Rétrocompatibilité : si photo unique existe
    else if (currentVerification.photo) {
        currentVerificationPhotos = [currentVerification.photo];
    }
    
    // Mettre à jour l'affichage
    updatePhotosGallery();
}

// Mise à jour du gestionnaire d'événement pour le bouton Photo
document.getElementById('photoBtn').addEventListener('click', function() {
    // Ouvrir le sélecteur de fichiers
    document.getElementById('photo-input').click();
});

// Ajout d'un input pour sélectionner des photos
document.addEventListener('DOMContentLoaded', function() {
    // S'assurer que l'élément photo-input existe sinon le créer
    let photoInput = document.getElementById('photo-input');
    if (!photoInput) {
        photoInput = document.createElement('input');
        photoInput.type = 'file';
        photoInput.id = 'photo-input';
        photoInput.accept = 'image/*';
        photoInput.style.display = 'none';
        photoInput.multiple = true; // Permet la sélection de plusieurs fichiers
        document.body.appendChild(photoInput);
    } else {
        photoInput.multiple = true; // S'assurer que multiple est activé
    }
    
    // Ajouter le conteneur pour la galerie de photos
    let galleryContainer = document.getElementById('photos-gallery');
    if (!galleryContainer) {
        galleryContainer = document.createElement('div');
        galleryContainer.id = 'photos-gallery';
        galleryContainer.className = 'photos-gallery';
        
        // Insérer après la section d'observations
        const observationsSection = document.querySelector('.observations-section');
        if (observationsSection) {
            observationsSection.insertAdjacentElement('afterend', galleryContainer);
        } else {
            document.querySelector('.verification-container').appendChild(galleryContainer);
        }
    }
    
    // Gestionnaire d'événement pour la sélection de photos
    photoInput.addEventListener('change', function(event) {
        if (event.target.files.length > 0) {
            Array.from(event.target.files).forEach(file => {
                const reader = new FileReader();
                reader.onload = function(e) {
                    addPhotoToVerification(e.target.result);
                };
                reader.readAsDataURL(file);
            });
        }
    });
});

// Modifier la fonction loadVerification pour charger les photos
function loadVerification(verifId) {
    // ...existing code...
    
    // Charger les photos de la vérification
    loadVerificationPhotos();
    
    // ...existing code...
}

// Modifier la fonction saveVerification pour sauvegarder les photos
function saveVerification() {
    // ...existing code...
    
    // S'assurer que les photos sont sauvegardées
    currentVerification.photos = [...currentVerificationPhotos];
    
    // ...existing code...
}