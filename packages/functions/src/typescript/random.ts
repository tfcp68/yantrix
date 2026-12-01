export function random(min?: number, max?: number): number {
	if (typeof min === 'number' && typeof max === 'number') return Math.floor(Math.random() * (max - min) + min);
	else return Math.round(Math.random());
}

export function weightedRandom(object: { [key: string]: number }): string {
	// https://trekhleb.medium.com/weighted-random-in-javascript-4748ab3a1500

	const objectKeys: string[] = Object.keys(object);
	const objectWeights: number[] = Object.values(object);

	if (objectKeys.length === 0) throw new Error('Weighted random object is empty');

	for (const value of objectWeights) {
		if (!Number.isInteger(value)) throw new Error('Weighted random object contains non-integer values');
		else if (value <= 0) throw new Error('Weighted random object contains values of 0 or less');
	}

	const weightsSum = objectWeights.reduce((acc, weight) => acc + weight, 0);
	const cumulativeWeights: number[] = [];
	let cumulativeWeight = 0;
	for (let index = 0; index < objectWeights.length; index++) {
		cumulativeWeight += objectWeights[index]! / weightsSum;
		cumulativeWeights.push(cumulativeWeight);
	}

	const randomNumber = Math.random();
	for (let i = 0; i < cumulativeWeights.length; i++) {
		if (cumulativeWeights[i]! >= randomNumber) return objectKeys[i]!;
	}
	throw new Error('Unexpected error, could not get weighted random value');
}
