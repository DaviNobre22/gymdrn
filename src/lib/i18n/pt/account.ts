export const account: typeof import('../en/account').account = {
	title: 'Backup e sincronização',
	settingsBack: 'Ajustes',
	hevy: {
		title: 'Importar do Hevy',
		hint: 'Traga seus treinos antigos para cá',
	},
	agents: {
		title: 'Agentes de IA',
		hint: 'Conecte o Claude ou o ChatGPT',
		lastUsed: (when) => `Agente de IA, último uso em ${when}`,
		unused: 'Agente de IA, ainda não usado',
		end: 'Desconectar',
		endLabel: (agent) => `Desconectar o ${agent}`,
		endTitle: (agent) => `Desconectar o ${agent}?`,
		endText: (name) => `Ele deixa de ver os treinos de ${name} na hora.`,
		withPhone: (count) =>
			count === 1
				? 'Desconectar também o agente de IA dessa pessoa'
				: `Desconectar também os ${count} agentes de IA dessa pessoa`,
	},
	restPush: {
		label: 'Aviso fora do app',
		off: 'Desligado',
		on: 'Ligado',
		hint: 'Uma notificação quando o descanso acaba, mesmo com o celular bloqueado. Precisa de sinal.',
		turningOn: 'Ligando…',
		problems: {
			'signed-out': 'Entre primeiro, em Backup e sincronização.',
			unsupported: 'Adicione o gymdrn à Tela de Início e ligue por lá.',
			blocked: 'As notificações estão bloqueadas. Permita para o gymdrn nos ajustes do celular.',
			failed: 'Não foi possível ligar. Confira o sinal e tente de novo.',
		},
	},
	shortStatus: {
		signedOut: 'Não conectado',
		ended: 'Sessão encerrada pelo dono',
		backedUp: 'Salvo no backup',
		syncing: 'Fazendo backup…',
		offline: 'Sem sinal',
		offlineWaiting: (count) =>
			count === 1 ? 'Sem sinal, 1 alteração pendente' : `Sem sinal, ${count} alterações pendentes`,
		failed: 'Sem conexão com o servidor',
		waiting: (count) => (count === 1 ? '1 alteração pendente' : `${count} alterações pendentes`),
		refused: (count) =>
			count === 1 ? '1 item não pôde ser salvo' : `${count} itens não puderam ser salvos`,
	},
	intro:
		'Tudo fica salvo só neste celular. Entre com um código para fazer backup e usar em outro celular. Os códigos vêm de quem administra este app.',
	signedOutIntro:
		'O que foi salvo no backup continua lá. Mudanças novas ficam só neste celular até você entrar de novo.',
	iosNote:
		'Adicione o gymdrn à Tela de Início e entre por lá. O app instalado guarda seus próprios dados, e cada código funciona uma vez.',
	endedNotice: 'A sessão deste celular foi encerrada. Seus treinos continuam aqui.',
	codeLabel: 'Código de convite',
	codeHint: '16 letras e números. Maiúsculas, espaços e traços não fazem diferença.',
	signIn: 'Entrar',
	signingIn: 'Entrando…',
	errors: {
		code: 'Esse código não funcionou. Confira e tente de novo, ou peça outro ao dono do app.',
		tooMany: 'Muitas tentativas. Espere 15 minutos e tente de novo.',
		offline: 'Sem sinal. Seu código continua aqui. Tente de novo quando o sinal voltar.',
		otherAccount: 'Este celular tem treinos de outra pessoa. Peça um código para essa pessoa.',
		failed: 'Algo deu errado no servidor. Tente de novo em instantes.',
	},
	syncStatus: {
		backedUp: 'Tudo salvo no backup',
		syncing: 'Fazendo backup…',
		offline: 'Sem sinal. Vamos tentar de novo quando o sinal voltar.',
		offlineNothing: 'Sem sinal. Nada neste celular está esperando backup.',
		offlineWaiting: (count) =>
			count === 1
				? 'Sem sinal. 1 alteração está salva neste celular e sobe quando o sinal voltar.'
				: `Sem sinal. ${count} alterações estão salvas neste celular e sobem quando o sinal voltar.`,
		failed: 'Sem conexão com o servidor. Tentando de novo em breve.',
		failedWaiting: (count) =>
			count === 1
				? 'Sem conexão com o servidor. 1 alteração está salva neste celular. Tentando de novo em breve.'
				: `Sem conexão com o servidor. ${count} alterações estão salvas neste celular. Tentando de novo em breve.`,
		waiting: (count) =>
			count === 1
				? '1 alteração está salva neste celular e sobe em breve.'
				: `${count} alterações estão salvas neste celular e sobem em breve.`,
		underWay: 'Todo o resto está salvo no backup. O treino em andamento sobe quando você terminar.',
		refused: (count) =>
			count === 1
				? '1 item não pôde ser salvo no backup. Ele continua neste celular.'
				: `${count} itens não puderam ser salvos no backup. Eles continuam neste celular.`,
	},
	lastSynced: (when) => `Último backup em ${when}`,
	backUpNow: 'Fazer backup agora',
	peopleLink: 'Pessoas e celulares',
	signOut: 'Sair da conta',
	signOutSheet: {
		title: 'Sair da conta neste celular?',
		text: 'Seus treinos continuam neste celular. Os novos não vão para o backup, e entrar de novo precisa de outro código.',
		owner:
			'É você quem gera os códigos. Sem outro celular conectado, você precisa do computador para entrar de novo.',
		waiting: (count) =>
			count === 1
				? '1 alteração ainda não está no backup.'
				: `${count} alterações ainda não estão no backup.`,
		confirm: 'Sair da conta',
		cancel: 'Cancelar',
	},
	peopleTitle: 'Pessoas e celulares',
	you: 'Você',
	thisPhone: 'Este celular',
	lastSeen: (when) => `Visto em ${when}`,
	noPhones: 'Nenhum celular ainda',
	codeUntil: (date) => `Código sem uso válido até ${date}`,
	newCode: 'Novo código',
	replaceCode: 'Trocar código',
	anotherPhone: 'Código para outro celular',
	endSession: 'Encerrar',
	endSessionLabel: (phone) => `Encerrar sessão em ${phone}`,
	notOwner: 'Só o dono deste app pode gerenciar pessoas e celulares.',
	loadFailed: 'Não foi possível carregar pessoas e celulares.',
	offline: 'Sem sinal. Conecte-se à internet para gerenciar pessoas e celulares.',
	retry: 'Tentar de novo',
	endSheet: {
		title: 'Encerrar esta sessão?',
		phone: (name, phone, when) => `${name}, ${phone}, visto em ${when}`,
		text: 'Este celular deixa de fazer backup. Os treinos continuam nele.',
		confirm: 'Encerrar sessão',
		cancel: 'Cancelar',
	},
	invite: 'Convidar alguém',
	inviteSheet: {
		title: 'Convidar alguém',
		nameLabel: 'Nome',
		nameRequired: 'Digite um nome para gerar um código.',
		makeCode: 'Gerar código',
		making: 'Gerando código…',
		cancel: 'Cancelar',
	},
	codeSheet: {
		title: (name) => `Código para ${name}`,
		worksUntil: (date) => `Funciona uma vez, até ${date}.`,
		shownOnce: 'Ele não será mostrado de novo.',
		share: 'Compartilhar',
		copy: 'Copiar',
		copied: 'Copiado',
		close: 'Fechar',
		copyFailed: 'Não foi possível copiar. Selecione o código e copie.',
	},
	actionErrors: {
		offline: 'Sem sinal. Tente de novo quando o sinal voltar.',
		forbidden: 'Só o dono deste app pode fazer isso.',
		missing: 'Esta pessoa não está mais aqui.',
		failed: 'Algo deu errado. Tente de novo.',
		invalid: 'Confira o que você digitou e tente de novo.',
	},
};
