Dossiers de l'application de ronde :

/data
  ├── /images    -> Placez ici toutes les images des étapes et le plan général
  ├── /annexes   -> Placez ici tous les documents annexes
  └── /config    -> Placez ici votre fichier Excel de configuration

Format du fichier Excel :
1. Feuille "Configuration" :
   Parametre      | Valeur
   --------------|----------------
   plan_general  | plan_general.jpg
   titre_ronde   | Nom de la ronde

2. Feuille "Etapes" :
   numero | titre     | image      | questions                  | niveaux
   -------|-----------|------------|----------------------------|----------------
   1      | Les Silos | silos.jpg | Question 1;Question 2     | Niveau1;Niveau2

Notes :
- Les images doivent être placées dans le dossier "images"
- Utilisez simplement le nom du fichier dans Excel (ex: "silos.jpg")
- Séparez les questions et les niveaux par des points-virgules (;)