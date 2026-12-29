# Battery Watch

Battery Watch liste les appareils à pile de votre Gladys dont le niveau est
sous un seuil que vous choisissez. Un widget de tableau de bord les affiche
groupés par gravité ou par pièce, des déclencheurs de scène vous préviennent
quand une pile faiblit, et une action de scène renvoie la liste pour qu'une
scène l'annonce à voix haute ou l'envoie dans un message.

Nécessite Gladys 5.1 ou plus récent.

## Configuration

1. Une intégration externe ne peut pas lire seule les appareils des autres
   intégrations : Battery Watch a donc besoin d'une clé d'API Gladys locale.
   Ouvrez l'onglet **Configuration** et renseignez si besoin l'**adresse de
   Gladys** (par exemple `http://192.168.1.10`, jamais `localhost` : l'intégration
   tourne dans son propre conteneur). Laissée vide, l'intégration essaie
   l'adresse par laquelle elle joint Gladys.
2. Cliquez sur **Relier Gladys** et saisissez l'e-mail et le mot de passe de
   votre compte Gladys. Ils servent une seule fois à créer la clé d'API et ne
   sont jamais conservés. Si l'authentification à deux facteurs est activée,
   créez une clé d'API à la main et collez-la dans **Clé d'API Gladys**.
3. Réglez le **seuil de pile faible** (20 % par défaut), le **seuil
   critique** (10 %) et la **marge de retour** (5 points : un appareil n'est
   rétabli qu'au-dessus du seuil + marge).
4. Cliquez sur **Vérifier les piles maintenant** : le message indique combien
   d'appareils à pile ont été trouvés.

La première lecture enregistre seulement la situation : aucune notification
n'est envoyée pour les piles déjà faibles. Changer l'adresse, la clé ou un
seuil enregistre une nouvelle situation de la même façon.

## Appareils sans nouvelles

Une pile morte ne prévient pas : Gladys garde le dernier niveau reçu, parfois
100 %. Un appareil qui n'envoie plus rien (aucune fonctionnalité) pendant le
**délai sans nouvelles** (48 h par défaut) est donc signalé « muet ».

- **Délai par appareil** : `Télécommande=0; Détecteur fumée=26`. Mettez 0 pour
  les boutons et télécommandes qui n'émettent que lorsqu'on les utilise.
- Les détecteurs de fumée, de CO et de fuite sont surveillés même sans
  fonctionnalité batterie dans Gladys.
- Les valeurs rejouées en bloc (redémarrage de Zigbee2mqtt) sont ignorées.
- Après plus de 12 h d'arrêt de l'intégration, le délai repart de zéro.
- Créez une scène avec le déclencheur **Appareil sans nouvelles** pour être
  prévenu. Cette surveillance ne remplace pas le test mensuel d'un détecteur
  de fumée.

## Widget

Ajoutez **Piles faibles** à un tableau de bord. Dans ses réglages, choisissez
le regroupement : par **gravité** (critique / faible), par **pièce**, ou sans
regroupement (le plus bas d'abord).

## Déclencheurs de scène

- **Pile faible** : un appareil est passé sous le seuil de pile faible.
- **Pile critique** : un appareil est passé sous le seuil critique. Un
  appareil qui tombe directement en critique déclenche les deux : utilisez
  celui qui vous convient.
- **Pile rétablie** : un appareil est repassé au-dessus du seuil + marge.

Chaque déclencheur peut être limité à une pièce. Variables :
`{{triggerEvent.data.device}}`, `room`, `level`, `count`, `list`, `names`
(et `severity` pour le déclencheur de pile faible).

## Action de scène

**Lister les piles faibles** renvoie `count`, `has_low`, `list` (« Porte 8 %,
Entrée 12 % ») et `names`, pour les actions suivantes de la scène (annonce,
message). Elle peut être limitée à une pièce ou aux appareils critiques. Elle
utilise la dernière lecture de l'intégration (toutes les 10 minutes par
défaut).

Astuce : une scène planifiée chaque matin, avec **Lister les piles faibles**,
puis une condition sur `has_low`, puis votre annonce.

## Limites

- Les appareils dont le niveau de pile est inconnu (jamais remonté) sont
  ignorés tant qu'ils n'en remontent pas un.
- Les appareils qui ne remontent qu'un indicateur « pile faible » n'ont pas de
  niveau : ils sont listés comme faibles, sans pourcentage.
