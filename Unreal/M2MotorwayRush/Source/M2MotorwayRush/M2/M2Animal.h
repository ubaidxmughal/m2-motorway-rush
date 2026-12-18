// M-2 Motorway Rush - stray dogs that cross the motorway.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "M2Animal.generated.h"

class UBoxComponent;
class USceneComponent;
class UStaticMesh;
class UMaterialInstanceDynamic;

UENUM()
enum class EM2DogState : uint8 { Waiting, Crossing, Frozen, Leaving, Flying, Limping, Done };

UCLASS()
class AM2Animal : public AActor
{
	GENERATED_BODY()

public:
	AM2Animal();

	/** Builds a low-poly dog or donkey under Parent. Legs receive the 4 hip pivots (FL, FR, BL, BR). */
	static void BuildQuadruped(AActor* Owner, USceneComponent* Parent, float Scale, const FLinearColor& Coat, bool bDonkey, TArray<TObjectPtr<USceneComponent>>& OutLegs);

	void Setup(int32 Seed, double InS, bool bFromLeft);

	/** Called by the director when the player's car hits the dog. */
	void Hit(const FVector& CarVelocity);

	virtual void Tick(float DeltaSeconds) override;

	double S = 0;
	double X = 0;
	EM2DogState State = EM2DogState::Waiting;
	bool bWarned = false;
	bool bWasHit = false;

	bool IsOnRoad() const { return FMath::Abs(X) < 18.5 && (State == EM2DogState::Crossing || State == EM2DogState::Frozen); }

	UPROPERTY(VisibleAnywhere)
	TObjectPtr<UBoxComponent> Box;

private:
	void Bark(float Volume = 1.f);
	void PlaceOnRoad(float FacingYawOffset);

	UPROPERTY()
	TObjectPtr<USceneComponent> Visual;

	UPROPERTY()
	TArray<TObjectPtr<USceneComponent>> Legs;

	UPROPERTY()
	TObjectPtr<class USkeletalMeshComponent> Skel;

	UPROPERTY()
	TObjectPtr<class UAnimSequence> CurrentAnim;

	void PlayAnim(const TCHAR* Name, float Rate);

	double XTarget = 0;
	float Speed = 4.1f;
	float Timer = 0;
	float FreezeAt = 999;
	float Clock = 0;
	float BarkCooldown = 0;
	float TriggerDistance = 90;
	bool bTurnBack = false;
	int32 Dir = 1;
};
