// M-2 Motorway Rush - game mode: spawns the motorway, the director and the player's car.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "M2GameMode.generated.h"

UCLASS()
class AM2GameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	AM2GameMode();

	virtual void StartPlay() override;
	virtual APawn* SpawnDefaultPawnFor_Implementation(AController* NewPlayer, AActor* StartSpot) override;

private:
	void SpawnEnvironmentIfMissing();
};
