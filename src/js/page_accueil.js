// Attendre que le DOM soit chargé
document.addEventListener('DOMContentLoaded', () => {
    // Nettoyage du localStorage : suppression des anciens IDs string de type de ronde
    const cleanTypeIds = (arr) => Array.isArray(arr) ? arr.map(id => (id === '*' ? '*' : parseInt(id))).filter(id => id === '*' || (!isNaN(id) && typeof id === 'number')) : [];
    try {
        let rondeTypes = JSON.parse(localStorage.getItem('ronde_types') || '[]');
        rondeTypes = cleanTypeIds(rondeTypes);
        localStorage.setItem('ronde_types', JSON.stringify(rondeTypes));
        // Nettoyer aussi les autres clés si besoin
        ['rondeActuelleTypeId', 'rondeActuelleType'].forEach(key => {
            let val = localStorage.getItem(key);
            if (val && typeof val === 'string' && val.startsWith('type_')) {
                localStorage.removeItem(key);
            }
        });
    } catch (e) {
        console.warn('Nettoyage localStorage échoué:', e);
    }
    // Initialisation de la page
    console.log('Page d\'accueil chargée');

    // Ajouter des effets de transition aux cartes du menu
    const menuItems = document.querySelectorAll('.menu-item');

    menuItems.forEach(item => {
        // Ajouter un effet de survol
        item.addEventListener('mouseenter', () => {
            item.style.transform = 'translateY(-5px)';
        });

        item.addEventListener('mouseleave', () => {
            item.style.transform = 'translateY(0)';
        });

        // Ajouter un effet de clic
        item.addEventListener('click', () => {
            item.style.transform = 'scale(0.95)';
            setTimeout(() => {
                item.style.transform = 'scale(1)';
            }, 100);
        });
    });

    // --- LOGIQUE DE REPRISE DE RONDE ---
    async function checkForActiveRonde() {
        try {
            const user = JSON.parse(localStorage.getItem('user') || '{}');
            if (!user || (!user.id && !user.email)) return;

            console.log('🔍 [REPRISE] Vérification d\'une ronde active...');
            const result = await window.electron.invoke('get-active-ronde', {
                userId: user.id,
                userEmail: user.email
            });

            if (result.success && result.ronde) {
                const ronde = result.ronde;
                console.log('💡 [REPRISE] Ronde active trouvée:', ronde.id_lisible);

                // Afficher les infos dans le modal
                document.getElementById('activeRondeType').textContent = ronde.type_nom || ronde.type_id;
                document.getElementById('activeRondeDate').textContent = new Date(ronde.date_debut).toLocaleString();
                document.getElementById('activeRondeProgress').textContent = (ronde.progression || 0) + '%';

                // Modal désactivé - ne plus afficher
                // const modal = document.getElementById('resumeModal');
                // if (modal) {
                //     modal.style.display = 'flex';
                // }

                // Gérer le bouton Abandonner
                const btnAbandon = document.getElementById('btnAbandon');
                if (btnAbandon) {
                    btnAbandon.onclick = async () => {
                        if (confirm("Êtes-vous sûr de vouloir abandonner cette ronde ? Toutes les données non synchronisées seront perdues.")) {
                            await window.electron.invoke('mark-ronde-abandoned', { id_lisible: ronde.id_lisible });
                            if (modal) modal.style.display = 'none';
                            console.log('🗑️ [REPRISE] Ronde abandonnée');
                        }
                    };
                }

                // Gérer le bouton Reprendre
                const btnResume = document.getElementById('btnResume');
                if (btnResume) {
                    btnResume.onclick = () => {
                        console.log('🚀 [REPRISE] Reprise de la ronde:', ronde.id_lisible);

                        // Préparer les données de reprise pour etape.js / verification.js
                        const repriseData = {
                            rondeId: ronde.id_lisible,
                            typeId: ronde.type_id,
                            typeNom: ronde.type_nom,
                            derniereEtape: ronde.derniere_etape || 0,
                            derniereVerification: ronde.derniere_verification || 0,
                            verifications_data: ronde.verifications_data ? JSON.parse(ronde.verifications_data) : {}
                        };

                        localStorage.setItem('reprise_ronde_data', JSON.stringify(repriseData));
                        localStorage.setItem('rondeActuelleId', ronde.id_lisible);
                        localStorage.setItem('rondeActuelleTypeId', ronde.type_id);

                        // Si on a des données de vérification, les restaurer aussi dans le localStorage local
                        if (ronde.verifications_data) {
                            const allVerifs = JSON.parse(localStorage.getItem('verifications') || '{}');
                            allVerifs[ronde.id_lisible] = JSON.parse(ronde.verifications_data);
                            localStorage.setItem('verifications', JSON.stringify(allVerifs));
                        }

                        // Rediriger vers l'étape appropriée
                        const targetPage = 'etape.html';
                        // On va toujours vers etape.html d'abord pour initialiser le store
                        const url = `${targetPage}?rondeId=${ronde.id_lisible}&etape=${repriseData.derniereEtape}&reprise=true`;
                        window.electron.invoke('navigate', url);
                    };
                }
            }
        } catch (error) {
            console.error('❌ [REPRISE] Erreur lors de la détection:', error);
        }
    }

    // Vérification désactivée - modal de reprise supprimé
    // setTimeout(checkForActiveRonde, 500);
});
